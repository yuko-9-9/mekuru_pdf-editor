import * as pdfjs from 'pdfjs-dist';

pdfjs.GlobalWorkerOptions.workerSrc =
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.2.67/build/pdf.worker.mjs';

const $ = (id) => document.getElementById(id);
const canvas = $('pdfCanvas');
const overlay = $('annOverlay');
const notice = $('notice');
const status = $('status');

let uid = 1;
const S = {
  docs: [], // { id, name, bytes, pdf, lib }
  pages: [], // { key, docId, num, rot, anns: [] }
  cur: 0,
  zoom: 1.2,
  tool: 'select',
  color: '#e5484d',
  // ツールごとに最後に使った色を覚える
  colors: { text: '#1c2024', note: '#ffdd33', pen: '#e5484d', hi: '#ffdd33', rect: '#e5484d', ellipse: '#e5484d', arrow: '#e5484d', white: '#ffffff' },
  width: 3, // 線の太さ（pt）
  size: 16, // 文字の大きさ（pt）
  selected: new Set(), // 抽出対象の頁（page.key）
  selAnn: null, // 選択中の注釈 id
};

const byDoc = (id) => S.docs.find((d) => d.id === id);
const curItem = () => S.pages[S.cur];

function say(msg) {
  notice.textContent = msg;
  notice.classList.toggle('show', !!msg);
  window.clearTimeout(say.t);
  if (msg) say.t = window.setTimeout(() => notice.classList.remove('show'), 4000);
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

const baseName = () => (S.docs[0]?.name || 'document.pdf').replace(/\.pdf$/i, '');

/* ---------- 自動保存（ブラウザーの IndexedDB に置く。サーバーには送らない） ---------- */
const store = {
  db: null,
  async open() {
    if (this.db) return this.db;
    this.db = await new Promise((ok, ng) => {
      const req = indexedDB.open('mekuru', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => ok(req.result);
      req.onerror = () => ng(req.error);
    });
    return this.db;
  },
  async run(mode, fn) {
    const db = await this.open();
    return new Promise((ok, ng) => {
      const tx = db.transaction('kv', mode);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => ok(req?.result);
      tx.onerror = () => ng(tx.error);
    });
  },
  get: (k) => store.run('readonly', (s) => s.get(k)),
  set: (k, v) => store.run('readwrite', (s) => s.put(v, k)),
  clear: () => store.run('readwrite', (s) => s.clear()),
};

function snapshotPages() {
  return S.pages.map((p) => ({ ...p, anns: structuredClone(p.anns) }));
}

let saveTimer = 0;
function scheduleSave() {
  window.clearTimeout(saveTimer);
  setSaved('…');
  saveTimer = window.setTimeout(saveNow, 400);
}
async function saveNow() {
  if (!S.pages.length) return;
  try {
    await store.set('session', {
      uid,
      docs: S.docs.map((d) => ({ id: d.id, name: d.name })),
      pages: snapshotPages(),
      cur: S.cur,
      zoom: S.zoom,
      selected: [...S.selected],
    });
    setSaved('自動保存済み');
  } catch (err) {
    console.error(err);
    setSaved('自動保存できませんでした');
  }
}
function setSaved(text) {
  $('saveState').textContent = text;
}

async function restore() {
  let sess;
  try {
    sess = await store.get('session');
  } catch {
    return false;
  }
  if (!sess?.pages?.length) return false;
  for (const d of sess.docs) {
    const bytes = await store.get(`doc:${d.id}`);
    if (bytes) await loadDoc(d.name, bytes, d.id, false);
  }
  S.pages = sess.pages.filter((p) => byDoc(p.docId));
  if (!S.pages.length) return false;
  uid = sess.uid;
  S.cur = Math.min(sess.cur, S.pages.length - 1);
  S.zoom = sess.zoom;
  S.selected = new Set(sess.selected);
  setSaved('前回の続きから');
  return true;
}

/* ---------- 元に戻す・やり直し ---------- */
const hist = { undo: [], redo: [] };
const histState = () => ({ pages: snapshotPages(), cur: S.cur, selected: [...S.selected] });
// 変更の直前に呼ぶ
function commit() {
  hist.undo.push(histState());
  if (hist.undo.length > 100) hist.undo.shift();
  hist.redo = [];
  updateHistButtons();
}
async function applyHist(from, to) {
  if (!from.length) return;
  to.push(histState());
  const st = from.pop();
  S.pages = st.pages;
  S.cur = Math.min(st.cur, S.pages.length - 1);
  S.selected = new Set(st.selected);
  S.selAnn = null;
  updateHistButtons();
  await renderAll();
  scheduleSave();
}
const undo = () => applyHist(hist.undo, hist.redo);
const redo = () => applyHist(hist.redo, hist.undo);
function updateHistButtons() {
  $('undoBtn').disabled = !hist.undo.length;
  $('redoBtn').disabled = !hist.redo.length;
}

/* ---------- 読み込み ---------- */
async function loadDoc(name, buf, id = `d${uid++}`, persist = true) {
  const bytes = new Uint8Array(buf);
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const lib = await PDFLib.PDFDocument.load(bytes.slice(), { ignoreEncryption: true });
  const doc = { id, name, bytes, pdf, lib };
  S.docs.push(doc);
  if (persist) await store.set(`doc:${id}`, bytes).catch(() => {});
  return doc;
}

function addPages(doc) {
  for (let n = 1; n <= doc.pdf.numPages; n++) {
    S.pages.push({ key: `${doc.id}-p${n}`, docId: doc.id, num: n, rot: 0, anns: [] });
  }
}

async function openFresh(file) {
  await store.clear().catch(() => {});
  S.docs = [];
  S.pages = [];
  S.selected = new Set();
  S.selAnn = null;
  S.cur = 0;
  hist.undo = [];
  hist.redo = [];
  updateHistButtons();
  addPages(await loadDoc(file.name, await file.arrayBuffer()));
  document.body.classList.remove('empty');
  await fitWidth(false);
  say('');
}

async function mergeFile(file) {
  if (!S.pages.length) return openFresh(file);
  const doc = await loadDoc(file.name, await file.arrayBuffer());
  commit();
  addPages(doc);
  say(`${file.name} を末尾に結合（${doc.pdf.numPages}頁）`);
}

async function withFile(input, fn) {
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  await loadFile(fn, f);
}

async function loadFile(fn, f) {
  try {
    setSaved('読み込み中…');
    await fn(f);
    await renderAll();
    scheduleSave();
  } catch (err) {
    console.error(err);
    say(`読み込みに失敗: ${err.message}`);
    setSaved('');
  }
}

async function closeDoc() {
  if (!S.pages.length) return;
  await store.clear().catch(() => {});
  S.docs = [];
  S.pages = [];
  S.selected = new Set();
  S.selAnn = null;
  hist.undo = [];
  hist.redo = [];
  updateHistButtons();
  overlay.innerHTML = '';
  canvas.width = canvas.height = 0;
  canvas.style.width = canvas.style.height = '0';
  $('thumbList').innerHTML = '';
  $('searchResults').innerHTML = '';
  $('searchInfo').textContent = '';
  setSaved('');
  render();
}

/* ---------- 表示 ---------- */
const view = { W: 0, H: 0 };

async function render() {
  const has = S.pages.length > 0;
  document.body.classList.toggle('empty', !has);
  if (!has) {
    status.textContent = '';
    $('pageTotal').textContent = '0';
    return;
  }
  const item = curItem();
  const doc = byDoc(item.docId);
  const pdfPage = await doc.pdf.getPage(item.num);
  const dpr = window.devicePixelRatio || 1;
  const vp = pdfPage.getViewport({ scale: S.zoom, rotation: (pdfPage.rotate + item.rot) % 360 });
  // 連続で描き直すと同じcanvasに重なるので、前の描画は止める
  if (render.task) render.task.cancel();
  canvas.width = Math.floor(vp.width * dpr);
  canvas.height = Math.floor(vp.height * dpr);
  canvas.style.width = `${vp.width}px`;
  canvas.style.height = `${vp.height}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const task = (render.task = pdfPage.render({ canvasContext: ctx, viewport: vp }));
  try {
    await task.promise;
  } catch (err) {
    if (err?.name === 'RenderingCancelledException') return;
    throw err;
  } finally {
    if (render.task === task) render.task = null;
  }
  view.W = vp.width;
  view.H = vp.height;
  overlay.setAttribute('viewBox', `0 0 ${vp.width} ${vp.height}`);
  overlay.style.width = `${vp.width}px`;
  overlay.style.height = `${vp.height}px`;
  drawOverlay();
  $('pageTotal').textContent = String(S.pages.length);
  $('pageInput').value = String(S.cur + 1);
  $('pageInput').max = String(S.pages.length);
  $('zoomLabel').textContent = `${Math.round(S.zoom * 100)}%`;
  $('prevBtn').disabled = S.cur === 0;
  $('nextBtn').disabled = S.cur === S.pages.length - 1;
  const names = [...new Set(S.pages.map((p) => byDoc(p.docId).name))].join(' + ');
  status.textContent = `${names}（${S.pages.length}ページ）`;
  status.title = status.textContent;
  markCurrentThumb();
}

function goPage(i) {
  if (i < 0 || i >= S.pages.length || i === S.cur) return;
  S.cur = i;
  S.selAnn = null;
  closeEditor(true);
  render();
  scheduleSave();
}

async function setZoom(z) {
  S.zoom = Math.max(0.3, Math.min(4, Math.round(z * 100) / 100));
  await render();
  scheduleSave();
}

async function fitWidth(draw = true) {
  if (!S.pages.length) return;
  const item = curItem();
  const pdfPage = await byDoc(item.docId).pdf.getPage(item.num);
  const base = pdfPage.getViewport({ scale: 1, rotation: (pdfPage.rotate + item.rot) % 360 });
  const wrap = document.querySelector('.canvas-area').clientWidth - 64;
  S.zoom = Math.max(0.3, Math.min(4, Math.min(wrap, 980) / base.width));
  if (draw) await setZoom(S.zoom);
}

async function renderThumb(li, item) {
  const doc = byDoc(item.docId);
  const pdfPage = await doc.pdf.getPage(item.num);
  const vp = pdfPage.getViewport({ scale: 0.3, rotation: (pdfPage.rotate + item.rot) % 360 });
  const c = li.querySelector('canvas');
  c.width = Math.floor(vp.width);
  c.height = Math.floor(vp.height);
  await pdfPage.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
}

function iconBtn(icon, title, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'icon-btn small';
  b.innerHTML = `<svg><use href="#i-${icon}"/></svg>`;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  return b;
}

let dragFrom = -1;
async function renderAll() {
  await render();
  const list = $('thumbList');
  list.innerHTML = '';
  S.pages.forEach((p, i) => {
    const li = document.createElement('li');
    li.dataset.i = String(i);
    li.draggable = true;
    li.title = 'クリックで表示・ドラッグで並べ替え';
    li.innerHTML = '<div class="thumb-img"><canvas></canvas></div><div class="thumb-row"></div>';
    if (p.anns.length) li.querySelector('.thumb-img').dataset.anns = String(p.anns.length);
    const row = li.querySelector('.thumb-row');
    const label = document.createElement('span');
    label.textContent = String(i + 1);
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.title = '抽出対象にする';
    chk.setAttribute('aria-label', `${i + 1}頁を抽出対象にする`);
    chk.checked = S.selected.has(p.key);
    chk.addEventListener('click', (e) => e.stopPropagation());
    chk.addEventListener('change', () => {
      chk.checked ? S.selected.add(p.key) : S.selected.delete(p.key);
      updateExtractBtn();
      scheduleSave();
    });
    row.append(
      chk, label,
      iconBtn('up', '前へ移動', () => movePage(i, i - 1)),
      iconBtn('down', '後ろへ移動', () => movePage(i, i + 1)),
      iconBtn('rotate', '回転', () => rotatePage(i)),
      iconBtn('trash', 'このページを削除', () => deletePage(i)),
    );
    li.addEventListener('click', () => goPage(i));
    li.addEventListener('dragstart', (e) => {
      dragFrom = i;
      li.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
    });
    li.addEventListener('dragend', () => {
      dragFrom = -1;
      li.classList.remove('dragging');
      list.querySelectorAll('.drop-before,.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    });
    li.addEventListener('dragover', (e) => {
      if (dragFrom < 0) return;
      e.preventDefault();
      e.stopPropagation();
      const after = e.offsetY > li.clientHeight / 2;
      li.classList.toggle('drop-after', after);
      li.classList.toggle('drop-before', !after);
    });
    li.addEventListener('dragleave', () => li.classList.remove('drop-before', 'drop-after'));
    li.addEventListener('drop', (e) => {
      if (dragFrom < 0) return;
      e.preventDefault();
      e.stopPropagation();
      const after = li.classList.contains('drop-after');
      let to = i + (after ? 1 : 0);
      if (dragFrom < to) to--;
      movePage(dragFrom, to);
    });
    list.append(li);
    renderThumb(li, p).catch(() => {});
  });
  markCurrentThumb();
  updateExtractBtn();
}

function updateExtractBtn() {
  const n = S.pages.filter((p) => S.selected.has(p.key)).length;
  $('extractBtn').textContent = n ? `選択を抽出（${n}）` : '選択を抽出';
}

function markCurrentThumb() {
  document.querySelectorAll('#thumbList li').forEach((li) => {
    const on = Number(li.dataset.i) === S.cur;
    li.classList.toggle('cur', on);
    if (on) li.scrollIntoView({ block: 'nearest' });
  });
}

/* ---------- ページ編集 ---------- */
async function movePage(from, to) {
  if (to < 0 || to >= S.pages.length || from === to) return;
  commit();
  const curKey = curItem().key;
  const [p] = S.pages.splice(from, 1);
  S.pages.splice(to, 0, p);
  S.cur = from === S.cur ? to : S.pages.findIndex((x) => x.key === curKey);
  await renderAll();
  scheduleSave();
}

async function rotatePage(i) {
  commit();
  S.pages[i].rot = (S.pages[i].rot + 90) % 360;
  await renderAll();
  scheduleSave();
}

async function deletePage(i) {
  if (S.pages.length <= 1) {
    say('最後の1頁は削除できません');
    return;
  }
  commit();
  const [p] = S.pages.splice(i, 1);
  S.selected.delete(p.key);
  if (i < S.cur || S.cur >= S.pages.length) S.cur--;
  S.cur = Math.max(0, S.cur);
  await renderAll();
  scheduleSave();
  say(`${i + 1}頁を削除（⌘Z / Ctrl+Z で元に戻せます）`);
}

/* ---------- 検索 ---------- */
async function doSearch() {
  const q = $('searchInput').value.trim();
  const box = $('searchResults');
  box.innerHTML = '';
  $('searchInfo').textContent = '';
  if (!q || !S.pages.length) return;
  $('searchInfo').textContent = '検索中…';
  const hits = [];
  const ql = q.toLowerCase();
  for (let i = 0; i < S.pages.length; i++) {
    const p = S.pages[i];
    const pdfPage = await byDoc(p.docId).pdf.getPage(p.num);
    const tc = await pdfPage.getTextContent();
    const text = tc.items.map((it) => it.str).join('').toLowerCase();
    let n = 0, at = 0;
    while ((at = text.indexOf(ql, at)) >= 0) { n++; at += ql.length; }
    if (n) hits.push({ i, n });
  }
  $('searchInfo').textContent = hits.length ? `${hits.length}頁で一致` : '一致なし';
  hits.forEach(({ i, n }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${i + 1}頁（${n}件）`;
    b.addEventListener('click', () => goPage(i));
    box.append(b);
  });
  if (hits.length) goPage(hits[0].i);
}

/* ---------- 注釈・書き込み ---------- */
// 種類: hi（マーカー）ink（ペン）note（付箋メモ）text（文字）rect（四角）ellipse（丸）arrow（矢印）white（白塗り）
// 位置は画面上の左上を原点にした 0〜1 の割合。大きさ（線・文字）は pt で持つ
const BOX_TYPES = new Set(['hi', 'rect', 'ellipse', 'white']);
const TOOLS = {
  select: { key: 'v', label: '選択・移動' },
  text: { key: 't', label: '文字' },
  note: { key: 'n', label: '付箋メモ' },
  pen: { key: 'p', label: 'ペン' },
  hi: { key: 'h', label: 'マーカー' },
  rect: { key: 'r', label: '四角' },
  ellipse: { key: 'o', label: '丸' },
  arrow: { key: 'a', label: '矢印' },
  white: { key: 'w', label: '白塗り（消す）' },
};
const LINE_H = 1.3;
const TEXT_FONT = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif';

const NS = 'http://www.w3.org/2000/svg';
function el(name, attrs = {}) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

const pathD = (pts, W, H) => pts.map((p, k) => `${k ? 'L' : 'M'}${p[0] * W} ${p[1] * H}`).join(' ');

function arrowHead(x1, y1, x2, y2, len) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const a1 = ang + Math.PI * 0.82, a2 = ang - Math.PI * 0.82;
  return [[x2 + Math.cos(a1) * len, y2 + Math.sin(a1) * len], [x2 + Math.cos(a2) * len, y2 + Math.sin(a2) * len]];
}

function textNode(a, x, y, z, withHalo) {
  const size = a.size || 12;
  const t = el('text', { x, y, 'font-size': size * z, fill: a.type === 'note' ? '#111' : a.color, 'font-family': TEXT_FONT });
  a.text.split('\n').forEach((line, i) => {
    const ts = el('tspan', { x, y: y + (i + 0.5) * LINE_H * size * z, 'dominant-baseline': 'central' });
    ts.textContent = line || ' ';
    t.append(ts);
  });
  if (withHalo) {
    t.style.paintOrder = 'stroke';
    t.style.stroke = '#fff';
    t.style.strokeWidth = `${size * 0.2 * z}px`;
    t.style.strokeLinejoin = 'round';
  }
  return t;
}

function annNode(a, W, H, z) {
  const g = el('g', { class: `ann ${a.type}`, 'data-id': a.id });
  const w = a.width || 3;
  if (a.type === 'hi') {
    g.append(el('rect', { x: a.x * W, y: a.y * H, width: a.w * W, height: a.h * H, fill: a.color, 'fill-opacity': 0.4 }));
  } else if (a.type === 'white') {
    g.append(el('rect', { x: a.x * W, y: a.y * H, width: a.w * W, height: a.h * H, fill: '#fff' }));
  } else if (a.type === 'rect') {
    g.append(el('rect', { x: a.x * W, y: a.y * H, width: a.w * W, height: a.h * H, fill: 'transparent', stroke: a.color, 'stroke-width': w * z }));
  } else if (a.type === 'ellipse') {
    g.append(el('ellipse', {
      cx: (a.x + a.w / 2) * W, cy: (a.y + a.h / 2) * H, rx: (a.w / 2) * W, ry: (a.h / 2) * H,
      fill: 'transparent', stroke: a.color, 'stroke-width': w * z,
    }));
  } else if (a.type === 'arrow') {
    const [x1, y1, x2, y2] = [a.x1 * W, a.y1 * H, a.x2 * W, a.y2 * H];
    const [h1, h2] = arrowHead(x1, y1, x2, y2, (6 + w * 2) * z);
    g.append(el('line', { x1, y1, x2, y2, stroke: 'transparent', 'stroke-width': Math.max(14, w * z) }));
    g.append(el('path', {
      d: `M${x1} ${y1}L${x2} ${y2}M${h1[0]} ${h1[1]}L${x2} ${y2}L${h2[0]} ${h2[1]}`,
      fill: 'none', stroke: a.color, 'stroke-width': w * z, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }));
  } else if (a.type === 'ink') {
    const d = pathD(a.points, W, H);
    // 細い線でも掴みやすいように、透明の太い線を下に敷く
    g.append(el('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(14, w * z) }));
    g.append(el('path', { d, fill: 'none', stroke: a.color, 'stroke-width': w * z, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  } else if (a.type === 'note') {
    g.append(el('circle', { cx: a.x * W, cy: a.y * H, r: 9 * z, fill: a.color, stroke: '#333', 'stroke-width': z }));
    g.append(textNode({ ...a, size: 12 }, a.x * W + 14 * z, a.y * H - 0.5 * LINE_H * 12 * z, z, true));
  } else if (a.type === 'text') {
    const t = textNode(a, a.x * W, a.y * H, z, false);
    g.append(t);
  }
  return g;
}

// 画面の大きさは書き出しPDFと同じ比率（pt × 倍率）で描く
function drawOverlay() {
  if (!S.pages.length) return;
  const item = curItem();
  const { W, H } = view;
  const z = S.zoom;
  overlay.innerHTML = '';
  overlay.dataset.tool = S.tool;
  for (const a of item.anns) {
    if (editing?.ann === a) continue;
    const g = annNode(a, W, H, z);
    overlay.append(g);
    if (a.id === S.selAnn) drawSelection(g, a, W, H);
  }
  if (gesture?.preview) overlay.append(gesture.preview);
  syncProps();
}

function drawSelection(g, a, W, H) {
  const bb = g.getBBox();
  const pad = 4;
  overlay.append(el('rect', {
    x: bb.x - pad, y: bb.y - pad, width: bb.width + pad * 2, height: bb.height + pad * 2,
    class: 'sel-box', fill: 'none',
  }));
  const handle = (cx, cy, name) => overlay.append(el('circle', { cx, cy, r: 6, class: 'handle', 'data-handle': name }));
  if (BOX_TYPES.has(a.type)) handle((a.x + a.w) * W, (a.y + a.h) * H, 'br');
  if (a.type === 'arrow') {
    handle(a.x1 * W, a.y1 * H, 'p1');
    handle(a.x2 * W, a.y2 * H, 'p2');
  }
}

function svgPoint(evt) {
  const r = overlay.getBoundingClientRect();
  return {
    u: Math.max(0, Math.min(1, (evt.clientX - r.left) / r.width)),
    v: Math.max(0, Math.min(1, (evt.clientY - r.top) / r.height)),
  };
}

function moveAnn(a, du, dv) {
  if (a.type === 'ink') a.points = a.points.map(([u, v]) => [u + du, v + dv]);
  else if (a.type === 'arrow') { a.x1 += du; a.y1 += dv; a.x2 += du; a.y2 += dv; }
  else { a.x += du; a.y += dv; }
}

function normBox(a) {
  if (a.w < 0) { a.x += a.w; a.w = -a.w; }
  if (a.h < 0) { a.y += a.h; a.h = -a.h; }
}

const findAnn = (id) => curItem()?.anns.find((x) => x.id === id);

let gesture = null;
overlay.addEventListener('pointerdown', (evt) => {
  if (!S.pages.length || evt.button > 0) return;
  if (editing) { closeEditor(true); return; }
  const { u, v } = svgPoint(evt);
  const { W, H } = view;
  const item = curItem();
  evt.preventDefault();
  const handle = evt.target.closest('[data-handle]');
  if (handle && S.selAnn) {
    overlay.setPointerCapture(evt.pointerId);
    gesture = { kind: 'resize', a: findAnn(S.selAnn), handle: handle.dataset.handle, before: histState(), moved: false };
    return;
  }
  const hit = evt.target.closest('[data-id]');
  if (S.tool === 'select' || (hit && hit.dataset.id === S.selAnn)) {
    S.selAnn = hit ? hit.dataset.id : null;
    drawOverlay();
    if (!hit) return;
    overlay.setPointerCapture(evt.pointerId);
    gesture = { kind: 'move', a: findAnn(S.selAnn), u0: u, v0: v, before: histState(), moved: false };
    return;
  }
  S.selAnn = null;
  overlay.setPointerCapture(evt.pointerId);
  if (S.tool === 'note' || S.tool === 'text') {
    openEditor({ type: S.tool, x: u, y: v });
    return;
  }
  const z = S.zoom;
  if (BOX_TYPES.has(S.tool)) {
    const a = { type: S.tool, x: u, y: v, w: 0, h: 0, color: S.color, width: S.width };
    gesture = { kind: 'box', a, u0: u, v0: v };
  } else if (S.tool === 'arrow') {
    const a = { type: 'arrow', x1: u, y1: v, x2: u, y2: v, color: S.color, width: S.width };
    gesture = { kind: 'arrow', a };
  } else if (S.tool === 'pen') {
    const a = { type: 'ink', points: [[u, v]], color: S.color, width: S.width };
    gesture = { kind: 'pen', a };
  }
  if (gesture) {
    gesture.preview = annNode(gesture.a, W, H, z);
    overlay.append(gesture.preview);
  }
});

overlay.addEventListener('pointermove', (evt) => {
  if (!gesture) return;
  const { u, v } = svgPoint(evt);
  const { W, H } = view;
  const g = gesture;
  if (g.kind === 'move') {
    moveAnn(g.a, u - g.u0, v - g.v0);
    g.u0 = u;
    g.v0 = v;
    g.moved = true;
    drawOverlay();
    return;
  }
  if (g.kind === 'resize') {
    if (g.handle === 'br') { g.a.w = u - g.a.x; g.a.h = v - g.a.y; }
    else if (g.handle === 'p1') { g.a.x1 = u; g.a.y1 = v; }
    else { g.a.x2 = u; g.a.y2 = v; }
    g.moved = true;
    drawOverlay();
    return;
  }
  if (g.kind === 'box') {
    Object.assign(g.a, { x: Math.min(u, g.u0), y: Math.min(v, g.v0), w: Math.abs(u - g.u0), h: Math.abs(v - g.v0) });
  } else if (g.kind === 'arrow') {
    Object.assign(g.a, { x2: u, y2: v });
  } else if (g.kind === 'pen') {
    g.a.points.push([u, v]);
  }
  const next = annNode(g.a, W, H, S.zoom);
  g.preview.replaceWith(next);
  g.preview = next;
});

function endGesture() {
  if (!gesture) return;
  const g = gesture;
  gesture = null;
  if (g.kind === 'move' || g.kind === 'resize') {
    if (g.kind === 'resize' && BOX_TYPES.has(g.a.type)) normBox(g.a);
    if (g.moved) {
      hist.undo.push(g.before);
      hist.redo = [];
      updateHistButtons();
      scheduleSave();
    }
    drawOverlay();
    return;
  }
  const a = g.a;
  let ok = false;
  if (g.kind === 'box') ok = a.w > 0.004 && a.h > 0.004;
  else if (g.kind === 'arrow') ok = Math.hypot(a.x2 - a.x1, a.y2 - a.y1) > 0.01;
  else if (g.kind === 'pen') ok = a.points.length > 2;
  if (ok) {
    commit();
    a.id = `a${uid++}`;
    curItem().anns.push(a);
    if (g.kind !== 'pen') S.selAnn = a.id;
    refreshThumbBadge();
    scheduleSave();
  }
  drawOverlay();
}
overlay.addEventListener('pointerup', endGesture);
overlay.addEventListener('pointercancel', () => { gesture = null; drawOverlay(); });

overlay.addEventListener('dblclick', (evt) => {
  const t = evt.target.closest('[data-id]');
  const a = t && findAnn(t.dataset.id);
  if (a && (a.type === 'note' || a.type === 'text')) openEditor(a);
});

async function deleteSelectedAnn() {
  if (!S.selAnn || !S.pages.length) return;
  commit();
  const item = curItem();
  item.anns = item.anns.filter((a) => a.id !== S.selAnn);
  S.selAnn = null;
  drawOverlay();
  refreshThumbBadge();
  scheduleSave();
}

function refreshThumbBadge() {
  const box = document.querySelector(`#thumbList li[data-i="${S.cur}"] .thumb-img`);
  if (!box) return;
  const n = curItem().anns.length;
  if (n) box.dataset.anns = String(n);
  else delete box.dataset.anns;
}

// 文字・付箋メモは、クリックした場所でそのまま入力する
const editor = $('textEditor');
let editing = null;
function openEditor(target) {
  const isNew = !target.id;
  const a = isNew
    ? { type: target.type, x: target.x, y: target.y, text: '', color: S.color, size: target.type === 'text' ? S.size : 12 }
    : target;
  editing = { ann: a, isNew };
  const z = S.zoom;
  const size = (a.size || 12) * z;
  editor.value = a.text;
  editor.className = `text-editor ${a.type}`;
  editor.style.fontSize = `${size}px`;
  editor.style.lineHeight = String(LINE_H);
  editor.style.color = a.type === 'note' ? '#111' : a.color;
  editor.style.left = `${a.x * view.W + (a.type === 'note' ? 14 * z : 0)}px`;
  editor.style.top = `${a.y * view.H - (a.type === 'note' ? size * LINE_H * 0.5 : 0)}px`;
  editor.hidden = false;
  autosize();
  drawOverlay();
  editor.focus();
  editor.select();
}
function autosize() {
  editor.style.height = 'auto';
  editor.style.width = 'auto';
  editor.style.height = `${editor.scrollHeight}px`;
  editor.style.width = `${Math.max(80, editor.scrollWidth + 8)}px`;
}
function closeEditor(save) {
  if (!editing) return;
  const { ann, isNew } = editing;
  editing = null;
  editor.hidden = true;
  const text = editor.value.replace(/\s+$/, '');
  if (save && text !== ann.text) {
    const item = curItem();
    commit();
    if (!text) item.anns = item.anns.filter((x) => x !== ann);
    else {
      ann.text = text;
      if (isNew) {
        ann.id = `a${uid++}`;
        item.anns.push(ann);
        S.selAnn = ann.id;
      }
    }
    refreshThumbBadge();
    scheduleSave();
  }
  drawOverlay();
}
editor.addEventListener('input', autosize);
editor.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); closeEditor(true); }
  if (e.key === 'Escape') { e.preventDefault(); closeEditor(false); }
});
editor.addEventListener('blur', () => closeEditor(true));

/* ---------- ツールと設定 ---------- */
function setTool(name) {
  closeEditor(true);
  S.tool = name;
  if (S.colors[name]) S.color = S.colors[name];
  document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === name)));
  if (name !== 'select') S.selAnn = null;
  drawOverlay();
}

// 選択中の書き込みがあればそれに、なければ次に描くものに効かせる
function applyProp(prop, value) {
  S[prop] = value;
  if (prop === 'color' && S.colors[S.tool]) S.colors[S.tool] = value;
  const a = S.selAnn && findAnn(S.selAnn);
  const target = prop === 'color' ? 'color' : prop === 'width' ? 'width' : 'size';
  if (a && !(a.type === 'white' && prop === 'color') && !(prop === 'size' && a.type !== 'text')) {
    commit();
    a[target] = value;
    scheduleSave();
  }
  drawOverlay();
}

function syncProps() {
  const a = S.selAnn && findAnn(S.selAnn);
  const color = a?.color || S.color;
  const width = a?.width || S.width;
  const size = a?.type === 'text' ? a.size : S.size;
  document.querySelectorAll('.swatch').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.color === color)));
  $('colorPick').value = color;
  document.querySelectorAll('[data-width]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.width) === width)));
  $('sizeSelect').value = String(size);
  $('deleteAnnBtn').disabled = !a;
  const tool = a ? a.type : S.tool;
  document.body.dataset.ctx = tool;
}

/* ---------- PDF書き出し ---------- */
// 画面上の位置（左上原点・0〜1）を、回転前のPDF座標に変換する
function pageMapper(box, R) {
  const { x: bx, y: by, width: w, height: h } = box;
  return (u, v) => {
    if (R === 90) return [bx + v * w, by + u * h];
    if (R === 180) return [bx + (1 - u) * w, by + v * h];
    if (R === 270) return [bx + (1 - v) * w, by + (1 - u) * h];
    return [bx + u * w, by + (1 - v) * h];
  };
}

// 文字はPDF標準フォントだと日本語が出せないので、高解像度の画像にして貼る
const textCache = new Map();
async function textImage(out, text, sizePt, color, halo) {
  const key = JSON.stringify([text, sizePt, color, halo]);
  if (textCache.has(key)) return textCache.get(key);
  const k = 4; // 4倍の解像度で描く
  const px = sizePt * k;
  const font = `${px}px ${TEXT_FONT}`;
  const lines = text.split('\n');
  const c = document.createElement('canvas');
  let ctx = c.getContext('2d');
  ctx.font = font;
  const pad = halo ? px * 0.15 : 0;
  c.width = Math.ceil(Math.max(1, ...lines.map((l) => ctx.measureText(l).width)) + pad * 2);
  c.height = Math.ceil(lines.length * px * LINE_H);
  ctx = c.getContext('2d');
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  lines.forEach((line, i) => {
    const y = (i + 0.5) * px * LINE_H;
    if (halo) {
      ctx.lineWidth = px * 0.2;
      ctx.strokeStyle = '#fff';
      ctx.strokeText(line, pad, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(line, pad, y);
  });
  const png = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  const img = await out.embedPng(new Uint8Array(await png.arrayBuffer()));
  const res = { img, w: c.width / k, h: c.height / k, pad: pad / k };
  textCache.set(key, res);
  return res;
}

async function buildPdf(indices) {
  const out = await PDFLib.PDFDocument.create();
  textCache.clear();
  const { rgb, degrees, LineCapStyle } = PDFLib;
  for (const i of indices) {
    const item = S.pages[i];
    const src = byDoc(item.docId).lib;
    const [copied] = await out.copyPages(src, [item.num - 1]);
    const orig = copied.getRotation().angle;
    const R = (((orig + item.rot) % 360) + 360) % 360;
    copied.setRotation(degrees(R));
    out.addPage(copied);
    const page = out.getPage(out.getPageCount() - 1);
    const box = page.getCropBox();
    const map = pageMapper(box, R);
    // 画面上の幅・高さ（回転後, pt）
    const [DW, DH] = R % 180 ? [box.height, box.width] : [box.width, box.height];
    const line = (p, q, c, w) => page.drawLine({
      start: { x: p[0], y: p[1] }, end: { x: q[0], y: q[1] }, thickness: w, color: c, lineCap: LineCapStyle.Round,
    });
    // 画面上の左上 (u, v) に、幅 w・高さ h（pt）の画像を回転を打ち消して置く
    const placeImage = (img, u, v, w, h) => {
      const [x, y] = map(u, v + h / DH);
      page.drawImage(img, { x, y, width: w, height: h, rotate: degrees(R) });
    };
    for (const a of item.anns) {
      const hex = a.color || '#000000';
      const c = rgb(...Object.values(hexRgb(hex)));
      const w = a.width || 3;
      if (BOX_TYPES.has(a.type)) {
        const [x1, y1] = map(a.x, a.y);
        const [x2, y2] = map(a.x + a.w, a.y + a.h);
        const r = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
        if (a.type === 'hi') page.drawRectangle({ ...r, color: c, opacity: 0.4 });
        else if (a.type === 'white') page.drawRectangle({ ...r, color: rgb(1, 1, 1) });
        else if (a.type === 'rect') page.drawRectangle({ ...r, borderColor: c, borderWidth: w });
        else page.drawEllipse({ x: r.x + r.width / 2, y: r.y + r.height / 2, xScale: r.width / 2, yScale: r.height / 2, borderColor: c, borderWidth: w });
      } else if (a.type === 'arrow') {
        // 矢じりは画面上の向きで計算してから変換する
        const [x1, y1, x2, y2] = [a.x1 * DW, a.y1 * DH, a.x2 * DW, a.y2 * DH];
        const heads = arrowHead(x1, y1, x2, y2, 6 + w * 2);
        const P = (x, y) => map(x / DW, y / DH);
        const tip = P(x2, y2);
        line(P(x1, y1), tip, c, w);
        heads.forEach((h) => line(P(h[0], h[1]), tip, c, w));
      } else if (a.type === 'ink' && a.points.length > 1) {
        const pts = a.points.map(([u, v]) => map(u, v));
        for (let k = 1; k < pts.length; k++) line(pts[k - 1], pts[k], c, w);
      } else if (a.type === 'note') {
        const [cx, cy] = map(a.x, a.y);
        page.drawCircle({ x: cx, y: cy, size: 9, color: c, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 1 });
        const t = await textImage(out, a.text, 12, '#111111', true);
        placeImage(t.img, a.x + (14 - t.pad) / DW, a.y - t.h / 2 / DH, t.w, t.h);
      } else if (a.type === 'text') {
        const t = await textImage(out, a.text, a.size || 16, hex, false);
        placeImage(t.img, a.x, a.y, t.w, t.h);
      }
    }
  }
  return out.save();
}

async function exportPdf() {
  if (!S.pages.length) return say('先にPDFを開いてください');
  closeEditor(true);
  try {
    setSaved('書き出し中…');
    const bytes = await buildPdf(S.pages.map((_, i) => i));
    download(new Blob([bytes], { type: 'application/pdf' }), `${baseName()}-edited.pdf`);
    setSaved('書き出しました');
  } catch (err) {
    console.error(err);
    say(`書き出しに失敗しました: ${err.message}`);
    setSaved('');
  }
}

async function extractPdf() {
  const idx = S.pages.map((p, i) => (S.selected.has(p.key) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return say('左の一覧で、抽出したいページにチェックを入れてください');
  try {
    const bytes = await buildPdf(idx);
    download(new Blob([bytes], { type: 'application/pdf' }), `${baseName()}-extract.pdf`);
  } catch (err) {
    console.error(err);
    say(`抽出に失敗しました: ${err.message}`);
  }
}

function saveAnns() {
  if (!S.pages.length) return say('先にPDFを開いてください');
  const data = { pages: S.pages.map((p) => ({ key: p.key, anns: p.anns })) };
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `${baseName()}-annotations.json`);
}

async function loadAnns(file) {
  const data = JSON.parse(await file.text());
  const byKey = new Map(data.pages.map((p) => [p.key, p.anns]));
  let n = 0;
  commit();
  for (const p of S.pages) {
    if (byKey.has(p.key)) { p.anns = byKey.get(p.key); n++; }
  }
  for (const p of S.pages) for (const a of p.anns) if (!a.id) a.id = `a${uid++}`;
  say(n ? `${n}頁の書き込みを読み込みました` : '一致するページがありません');
  await renderAll();
  scheduleSave();
}

/* ---------- ボタン・キー操作 ---------- */
const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
const needDoc = (fn) => () => (S.pages.length ? fn() : say('先にPDFを開いてください'));

on('openBtn', 'click', () => $('openInput').click());
on('emptyOpenBtn', 'click', () => $('openInput').click());
on('mergeBtn', 'click', needDoc(() => $('mergeInput').click()));
on('exportBtn', 'click', exportPdf);
on('extractBtn', 'click', needDoc(extractPdf));
on('saveAnnBtn', 'click', saveAnns);
on('loadAnnBtn', 'click', needDoc(() => $('annInput').click()));
on('closeBtn', 'click', closeDoc);
on('openInput', 'change', (e) => withFile(e.target, openFresh));
on('mergeInput', 'change', (e) => withFile(e.target, mergeFile));
on('annInput', 'change', async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) await loadAnns(f).catch((err) => say(`読み込みに失敗: ${err.message}`));
});
// メニューは項目を選んだら閉じる
document.querySelectorAll('.menu').forEach((m) => {
  m.addEventListener('click', (e) => { if (e.target.closest('button')) m.removeAttribute('open'); });
});
document.addEventListener('click', (e) => {
  document.querySelectorAll('.menu[open]').forEach((m) => { if (!m.contains(e.target)) m.removeAttribute('open'); });
});

on('undoBtn', 'click', undo);
on('redoBtn', 'click', redo);
on('prevBtn', 'click', () => goPage(S.cur - 1));
on('nextBtn', 'click', () => goPage(S.cur + 1));
on('pageInput', 'change', (e) => goPage(Number(e.target.value) - 1));
on('zoomInBtn', 'click', () => setZoom(S.zoom * 1.2));
on('zoomOutBtn', 'click', () => setZoom(S.zoom / 1.2));
on('fitBtn', 'click', () => fitWidth());
on('rotateBtn', 'click', needDoc(() => rotatePage(S.cur)));
on('searchInput', 'keydown', (e) => { if (e.key === 'Enter') doSearch(); });
on('searchInput', 'search', doSearch);
document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
document.querySelectorAll('.swatch').forEach((b) => b.addEventListener('click', () => applyProp('color', b.dataset.color)));
on('colorPick', 'change', (e) => applyProp('color', e.target.value));
document.querySelectorAll('[data-width]').forEach((b) => b.addEventListener('click', () => applyProp('width', Number(b.dataset.width))));
on('sizeSelect', 'change', (e) => applyProp('size', Number(e.target.value)));
on('deleteAnnBtn', 'click', deleteSelectedAnn);
on('clearAnnBtn', 'click', () => {
  if (!S.pages.length || !curItem().anns.length) return;
  commit();
  curItem().anns = [];
  S.selAnn = null;
  drawOverlay();
  refreshThumbBadge();
  scheduleSave();
  say('このページの書き込みを消しました（⌘Z / Ctrl+Z で戻せます）');
});

// ツールのボタンにショートカットを添える
document.querySelectorAll('[data-tool]').forEach((b) => {
  const t = TOOLS[b.dataset.tool];
  b.title = `${t.label}（${t.key.toUpperCase()}）`;
  b.setAttribute('aria-label', t.label);
});

window.addEventListener('keydown', (e) => {
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.isComposing) return;
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod && k === 's') { e.preventDefault(); exportPdf(); return; }
  if (mod && k === 'o') { e.preventDefault(); $('openInput').click(); return; }
  if (mod && k === 'f') { e.preventDefault(); $('searchInput').focus(); return; }
  if (mod && (k === '=' || k === '+')) { e.preventDefault(); setZoom(S.zoom * 1.2); return; }
  if (mod && k === '-') { e.preventDefault(); setZoom(S.zoom / 1.2); return; }
  if (mod && k === '0') { e.preventDefault(); fitWidth(); return; }
  if (mod || e.altKey) return;
  if (k === 'delete' || k === 'backspace') { if (S.selAnn) { e.preventDefault(); deleteSelectedAnn(); } return; }
  if (k === 'escape') { S.selAnn = null; setTool('select'); return; }
  if (k === 'enter' && S.selAnn) {
    const a = findAnn(S.selAnn);
    if (a?.type === 'text' || a?.type === 'note') { e.preventDefault(); openEditor(a); }
    return;
  }
  if (S.selAnn && k.startsWith('arrow')) {
    // 選択中の書き込みを矢印キーで少しずつ動かす
    e.preventDefault();
    const step = (e.shiftKey ? 10 : 1);
    const du = (k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0) / view.W;
    const dv = (k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0) / view.H;
    if (!keyNudge) { commit(); keyNudge = true; }
    moveAnn(findAnn(S.selAnn), du, dv);
    drawOverlay();
    scheduleSave();
    return;
  }
  if (k === 'arrowleft' || k === 'pageup') { e.preventDefault(); goPage(S.cur - 1); return; }
  if (k === 'arrowright' || k === 'pagedown') { e.preventDefault(); goPage(S.cur + 1); return; }
  const tool = Object.entries(TOOLS).find(([, t]) => t.key === k);
  if (tool) setTool(tool[0]);
});
let keyNudge = false;
window.addEventListener('keyup', (e) => { if (e.key.startsWith('Arrow')) keyNudge = false; });

// トラックパッドのピンチ（ctrl+ホイール）で拡大縮小
document.querySelector('.stage').addEventListener('wheel', (e) => {
  if (!e.ctrlKey || !S.pages.length) return;
  e.preventDefault();
  window.clearTimeout(wheelTimer);
  wheelZoom = (wheelZoom || S.zoom) * Math.exp(-e.deltaY * 0.01);
  wheelTimer = window.setTimeout(() => { setZoom(wheelZoom); wheelZoom = 0; }, 60);
}, { passive: false });
let wheelTimer = 0, wheelZoom = 0;

// ファイルのドラッグ＆ドロップ（ページ並べ替えのドラッグとは区別する）
let dragDepth = 0;
const isFileDrag = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!isFileDrag(e)) return;
  dragDepth++;
  document.body.classList.add('file-over');
});
window.addEventListener('dragleave', (e) => {
  if (!isFileDrag(e)) return;
  if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('file-over'); }
});
window.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('file-over');
  const files = [...e.dataTransfer.files].filter((x) => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
  if (!files.length) return say('PDFファイルをドロップしてください');
  for (const f of files) await loadFile(S.pages.length ? mergeFile : openFresh, f);
});

window.addEventListener('beforeunload', () => { if (saveTimer) saveNow(); });

/* ---------- 起動 ---------- */
setTool('select');
updateHistButtons();
restore()
  .then((ok) => (ok ? renderAll() : render()))
  .catch((err) => { console.error(err); render(); });
