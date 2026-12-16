import * as pdfjs from 'pdfjs-dist';
import { chatPrompt } from './prompt.mjs';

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
  flows: {}, // ブロック編集の文書 id -> { id, W, H, m, blocks, marks, versions, src }
  assets: {}, // ブロックの画像 id -> dataURL（取り消しの記録に何度も複製しないよう分けて持つ）
  selBlock: null, // 選択中のブロック id
};

const byDoc = (id) => S.docs.find((d) => d.id === id);
const curItem = () => S.pages[S.cur];

// 白紙ページは pdf.js のページと同じ形で扱えるようにする
function blankPage(size) {
  return {
    rotate: 0,
    getViewport({ scale = 1, rotation = 0 }) {
      const [w, h] = rotation % 180 ? [size.h, size.w] : [size.w, size.h];
      return { width: w * scale, height: h * scale };
    },
    render({ canvasContext: ctx, viewport }) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, viewport.width, viewport.height);
      return { promise: Promise.resolve(), cancel() {} };
    },
    getTextContent: async () => ({ items: [] }),
  };
}
async function getPage(item, opts) {
  if (item.flowOf && S.flows[item.flowOf]) return flowPage(item, opts);
  if (item.blank) return blankPage(item.blank);
  return byDoc(item.docId).pdf.getPage(item.num);
}
const pageRot = (pdfPage, item) => (pdfPage.rotate + item.rot) % 360;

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
      flows: S.flows,
      assets: S.assets,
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
  S.flows = sess.flows || {};
  S.assets = sess.assets || {};
  S.pages = sess.pages.filter((p) => p.blank || byDoc(p.docId));
  if (!S.pages.length) return false;
  uid = sess.uid;
  S.cur = Math.max(0, Math.min(Math.trunc(Number(sess.cur)) || 0, S.pages.length - 1));
  S.zoom = sess.zoom;
  S.selected = new Set(sess.selected);
  setSaved('前回の続きから');
  return true;
}

/* ---------- 元に戻す・やり直し ---------- */
const hist = { undo: [], redo: [] };
const histState = () => ({ pages: snapshotPages(), flows: structuredClone(S.flows), cur: S.cur, selected: [...S.selected] });
// 変更の直前に呼ぶ
function commit() {
  hist.undo.push(histState());
  if (hist.undo.length > 100) hist.undo.shift();
  hist.redo = [];
  updateHistButtons();
}
async function applyHist(from, to) {
  if (!from.length) return;
  if (flowEd) await closeFlowEditor(true);
  to.push(histState());
  const st = from.pop();
  S.pages = st.pages;
  S.flows = st.flows || {};
  S.selBlock = null;
  closeMarkPop();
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
  // 先に読み込んでみて、壊れたファイルなら今の作業は残す
  const buf = await file.arrayBuffer();
  const doc = await loadDoc(file.name, buf, `d${uid++}`, false);
  await store.clear().catch(() => {});
  await store.set(`doc:${doc.id}`, doc.bytes).catch(() => {});
  S.docs = [doc];
  thumbCache.clear();
  S.pages = [];
  S.flows = {};
  S.assets = {};
  S.selBlock = null;
  S.selected = new Set();
  S.selAnn = null;
  S.cur = 0;
  hist.undo = [];
  hist.redo = [];
  updateHistButtons();
  addPages(doc);
  document.body.classList.remove('empty');
  await fitPage(false);
  say('');
  showHint();
}

async function mergeFile(file) {
  if (!S.pages.length) return openFresh(file);
  const doc = await loadDoc(file.name, await file.arrayBuffer());
  commit();
  addPages(doc);
  say(`${file.name} を末尾に結合（${doc.pdf.numPages}ページ）`);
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
  closeFlowEditor(false);
  closeMarkPop();
  S.docs = [];
  S.pages = [];
  S.flows = {};
  S.assets = {};
  S.selBlock = null;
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
  const pdfPage = await getPage(item, { skip: flowEd?.b.id, marks: true });
  const dpr = window.devicePixelRatio || 1;
  const vp = pdfPage.getViewport({ scale: S.zoom, rotation: pageRot(pdfPage, item) });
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
  if (editing) placeEditor();
  drawFlowLayer();
  if (flowEd) placeFlowEditor();
  $('convertFlowBtn').hidden = !!item.flowOf;
  $('revertFlowBtn').hidden = !item.flowOf;
  $('pageTotal').textContent = String(S.pages.length);
  $('pageInput').value = String(S.cur + 1);
  $('pageInput').max = String(S.pages.length);
  $('zoomLabel').textContent = `${Math.round(S.zoom * 100)}%`;
  $('prevBtn').disabled = S.cur === 0;
  $('nextBtn').disabled = S.cur === S.pages.length - 1;
  const names = [...new Set(S.docs.map((d) => d.name))].join(' + ') || '新しい文書';
  status.textContent = `${names}（${S.pages.length}ページ）`;
  status.title = status.textContent;
  markCurrentThumb();
}

function goPage(i) {
  i = Math.trunc(Number(i));
  if (!Number.isInteger(i)) return;
  i = Math.max(0, Math.min(i, S.pages.length - 1));
  if (i === S.cur) { render(); return; }
  closeEditor(true);
  if (flowEd) closeFlowEditor(true);
  closeMarkPop();
  S.cur = i;
  S.selAnn = null;
  render();
  scheduleSave();
}

async function setZoom(z) {
  S.zoom = Math.max(0.3, Math.min(4, Math.round(z * 100) / 100));
  await render();
  scheduleSave();
}

async function fitTo(mode, draw = true) {
  if (!S.pages.length) return;
  const item = curItem();
  const pdfPage = await getPage(item);
  const base = pdfPage.getViewport({ scale: 1, rotation: pageRot(pdfPage, item) });
  const area = document.querySelector('.canvas-area');
  const cs = getComputedStyle(area);
  const w = area.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const h = area.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  let z = Math.min(w, 1000) / base.width;
  if (mode === 'page') z = Math.min(z, h / base.height);
  S.zoom = Math.max(0.3, Math.min(4, z));
  if (draw) await setZoom(S.zoom);
}
const fitWidth = (draw) => fitTo('width', draw);
const fitPage = (draw) => fitTo('page', draw);

// サムネイルは見えたものから描く（ページが多くても重くならないように）
const thumbObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    thumbObserver.unobserve(e.target);
    const item = S.pages.find((p) => p.key === e.target.dataset.key);
    if (item) renderThumb(e.target, item).catch(() => {});
  }
}, { rootMargin: '300px' });

// 描いたサムネイルはページごとに取っておき、並べ替えなどで作り直すときに使い回す
const thumbCache = new Map(); // key -> { rot, canvas }
async function renderThumb(li, item) {
  const hit = thumbCache.get(item.key);
  if (hit && hit.rot === item.rot) {
    li.querySelector('canvas').replaceWith(hit.canvas);
    return;
  }
  const pdfPage = await getPage(item);
  const vp = pdfPage.getViewport({ scale: 0.3, rotation: pageRot(pdfPage, item) });
  const c = document.createElement('canvas');
  c.width = Math.floor(vp.width);
  c.height = Math.floor(vp.height);
  await pdfPage.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  thumbCache.set(item.key, { rot: item.rot, canvas: c });
  li.querySelector('canvas')?.replaceWith(c);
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
    li.dataset.key = p.key;
    li.draggable = true;
    li.title = 'クリックで表示・ドラッグで並べ替え';
    li.innerHTML = '<div class="thumb-img"><canvas></canvas></div><div class="thumb-row"></div>';
    if (p.anns.length) li.querySelector('.thumb-img').dataset.anns = String(p.anns.length);
    li.querySelector('.thumb-img').title = p.anns.length ? `書き込み ${p.anns.length}件` : '';
    const row = li.querySelector('.thumb-row');
    const label = document.createElement('span');
    label.textContent = String(i + 1);
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.title = '抽出対象にする';
    chk.setAttribute('aria-label', `${i + 1}ページを抽出対象にする`);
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
      iconBtn('copy', 'このページを複製', () => duplicatePage(i)),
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
    const cached = thumbCache.get(p.key);
    if (cached && cached.rot === p.rot) renderThumb(li, p);
    else thumbObserver.observe(li);
  });
  markCurrentThumb();
  updateExtractBtn();
  // ページ構成が変わったら、古い検索結果は使えない（検索中なら止める）
  searchRun++;
  $('searchResults').innerHTML = '';
  $('searchInfo').textContent = '';
}

function updateExtractBtn() {
  const n = S.pages.filter((p) => S.selected.has(p.key)).length;
  $('extractBtn').querySelector('span').textContent = `チェックしたページを抽出（${n}）`;
  $('extractBtn').disabled = !n;
  $('selBar').hidden = !n;
  $('selCount').textContent = `${n}ページ選択中`;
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

// ページを右に90度回したとき、書き込みも中身に合わせて一緒に回す
// 位置は画面上の割合なので (u, v) → (1 − v, u)。W×H のページが H×W になる
function rotateAnn(a, W, H) {
  const P = ([u, v]) => [1 - v, u];
  if (a.type === 'ink') a.points = a.points.map(P);
  else if (a.type === 'arrow') {
    [a.x1, a.y1] = P([a.x1, a.y1]);
    [a.x2, a.y2] = P([a.x2, a.y2]);
  } else if (a.type === 'image') {
    // 画像は向きを変えず、中心だけ動かす（見た目の大きさはそのまま）
    const [cx, cy] = P([a.x + a.w / 2, a.y + a.h / 2]);
    let w = (a.w * W) / H, h = (a.h * H) / W;
    const k = Math.min(1, 1 / w, 1 / h);
    w *= k; h *= k;
    Object.assign(a, { x: Math.max(0, Math.min(1 - w, cx - w / 2)), y: Math.max(0, Math.min(1 - h, cy - h / 2)), w, h });
  } else if (BOX_TYPES.has(a.type)) {
    Object.assign(a, { x: 1 - (a.y + a.h), y: a.x, w: a.h, h: a.w });
  } else {
    [a.x, a.y] = P([a.x, a.y]);
  }
}

async function rotatePage(i) {
  if (S.pages[i].flowOf) return say('ブロック編集のページは回転できません');
  closeEditor(true);
  commit();
  const item = S.pages[i];
  const pdfPage = await getPage(item);
  const vp = pdfPage.getViewport({ scale: 1, rotation: pageRot(pdfPage, item) });
  item.anns.forEach((a) => rotateAnn(a, vp.width, vp.height));
  item.rot = (item.rot + 90) % 360;
  if (i === S.cur) await fitPage(false);
  await renderAll();
  scheduleSave();
}

const cloneAnns = (anns) => structuredClone(anns).map((a) => ({ ...a, id: `a${uid++}` }));

async function duplicatePage(i) {
  if (S.pages[i].flowOf) return say('ブロック編集のページは複製できません（ブロックの複製は ⌘D / Ctrl+D）');
  commit();
  const src = S.pages[i];
  const copy = { ...src, key: `${src.key}-c${uid++}`, anns: cloneAnns(src.anns) };
  S.pages.splice(i + 1, 0, copy);
  S.cur = i + 1;
  await renderAll();
  scheduleSave();
  say(`${i + 1}ページを複製しました`);
}

async function addBlankPage() {
  if (!S.pages.length) return;
  commit();
  // 今のページと同じ大きさの白紙を、今のページの後ろに入れる
  const item = curItem();
  const pdfPage = await getPage(item);
  const vp = pdfPage.getViewport({ scale: 1, rotation: pageRot(pdfPage, item) });
  const page = { key: `blank-${uid++}`, blank: { w: vp.width, h: vp.height }, rot: 0, anns: [] };
  S.pages.splice(S.cur + 1, 0, page);
  S.cur += 1;
  await renderAll();
  scheduleSave();
  say('白紙のページを追加しました');
}

async function deletePage(i) {
  if (S.pages[i].flowOf && flowOf(S.pages[i])) return deleteFlowPage(i);
  if (S.pages.length <= 1) {
    say('最後の1ページは削除できません');
    return;
  }
  commit();
  const [p] = S.pages.splice(i, 1);
  S.selected.delete(p.key);
  if (i < S.cur || S.cur >= S.pages.length) S.cur--;
  S.cur = Math.max(0, S.cur);
  await renderAll();
  scheduleSave();
  say(`${i + 1}ページを削除（⌘Z / Ctrl+Z で元に戻せます）`);
}

/* ---------- 検索 ---------- */
let searchRun = 0;
async function doSearch() {
  const run = ++searchRun;
  const q = $('searchInput').value.trim();
  const box = $('searchResults');
  box.innerHTML = '';
  $('searchInfo').textContent = '';
  if (!q || !S.pages.length) return;
  $('searchInfo').textContent = '検索中…';
  const hits = [];
  const ql = q.toLowerCase();
  const pages = [...S.pages];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pdfPage = await getPage(p);
    const tc = await pdfPage.getTextContent();
    if (run !== searchRun) return; // 新しい検索が始まったらやめる
    const text = tc.items.map((it) => it.str).join('').toLowerCase();
    let n = 0, at = 0;
    while ((at = text.indexOf(ql, at)) >= 0) { n++; at += ql.length; }
    if (n) hits.push({ i, n, key: p.key });
  }
  $('searchInfo').textContent = hits.length ? `${hits.length}ページ` : 'なし';
  hits.forEach(({ i, n, key }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${i + 1}ページ（${n}件）`;
    b.addEventListener('click', () => goPage(S.pages.findIndex((x) => x.key === key)));
    box.append(b);
  });
  if (hits.length) goPage(hits[0].i);
}

/* ---------- 注釈・書き込み ---------- */
// 種類: hi（マーカー）ink（ペン）note（付箋メモ）text（文字）rect（四角）ellipse（丸）arrow（矢印）white（白で隠す）image（画像・署名・はんこ）
// 位置は画面上の左上を原点にした 0〜1 の割合。大きさ（線・文字）は pt で持つ
const BOX_TYPES = new Set(['hi', 'rect', 'ellipse', 'white', 'image']);
const TOOLS = {
  select: { key: 'v', label: '選択・移動', short: '選択' },
  text: { key: 't', label: '文字' },
  note: { key: 'n', label: '付箋メモ', short: 'メモ' },
  pen: { key: 'p', label: 'ペン' },
  hi: { key: 'h', label: 'マーカー' },
  rect: { key: 'r', label: '四角' },
  ellipse: { key: 'o', label: '丸' },
  arrow: { key: 'a', label: '矢印' },
  white: { key: 'w', label: '白で隠す（下の文字データは残ります）', short: '白で隠す' },
  retext: { key: 'e', label: 'PDFの文字を書き換える（行をクリック）', short: '文字を直す' },
  block: { key: 'b', label: 'ブロック編集（段落ごとに直す・並べ替える）', short: 'ブロック' },
};
const LINE_H = 1.3;
const TEXT_FONT = 'system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif';
const FONTS = {
  sans: TEXT_FONT,
  serif: '"Hiragino Mincho ProN", "Yu Mincho", "YuMincho", "Noto Serif JP", "Times New Roman", serif',
  mono: 'ui-monospace, Menlo, Consolas, "Noto Sans Mono", monospace',
};
const fontOf = (a) => FONTS[a.font] || TEXT_FONT;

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
  const t = el('text', { x, y, 'font-size': size * z, fill: a.type === 'note' ? '#111' : a.color, 'font-family': fontOf(a) });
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
  // 大きさを変えている途中で幅や高さがマイナスになっても描けるようにする
  if (BOX_TYPES.has(a.type) && (a.w < 0 || a.h < 0)) { a = { ...a }; normBox(a); }
  if (a.type === 'hi') {
    g.append(el('rect', { x: a.x * W, y: a.y * H, width: a.w * W, height: a.h * H, fill: a.color, 'fill-opacity': 0.45, style: 'mix-blend-mode:multiply' }));
  } else if (a.type === 'image') {
    g.append(el('image', { href: a.src, x: a.x * W, y: a.y * H, width: a.w * W, height: a.h * H, preserveAspectRatio: 'none' }));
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
  const pad = BOX_TYPES.has(a.type) ? 0 : 4;
  overlay.append(el('rect', {
    x: bb.x - pad, y: bb.y - pad, width: bb.width + pad * 2, height: bb.height + pad * 2,
    class: 'sel-box', fill: 'none',
  }));
  const handle = (cx, cy, name) => overlay.append(el('circle', { cx, cy, r: 7, class: `handle h-${name}`, 'data-handle': name }));
  if (BOX_TYPES.has(a.type)) {
    const [x1, y1, x2, y2] = [a.x * W, a.y * H, (a.x + a.w) * W, (a.y + a.h) * H];
    handle(x1, y1, 'tl');
    handle(x2, y1, 'tr');
    handle(x1, y2, 'bl');
    handle(x2, y2, 'br');
  }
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
let lastTap = { id: null, t: 0 };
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
    const a = findAnn(S.selAnn);
    const h = handle.dataset.handle;
    // 動かす角の反対側を固定する
    const fixed = BOX_TYPES.has(a.type)
      ? [h.includes('l') ? a.x + a.w : a.x, h.includes('t') ? a.y + a.h : a.y]
      : null;
    const ratio = a.type === 'image' ? (a.w * W) / (a.h * H) : 0;
    gesture = { kind: 'resize', a, handle: h, fixed, ratio, before: histState(), moved: false };
    return;
  }
  const hit = evt.target.closest('[data-id]');
  const hitAnn = hit && findAnn(hit.dataset.id);
  const isText = (x) => x && (x.type === 'text' || x.type === 'note');
  // ダブルクリック（同じ書き込みを短い間に2回）、または文字ツールで既存の文字をクリックしたら、その文字を直す
  // pointerdown の detail はブラウザーによって 0 なので、自分で間隔を測る
  const dbl = hitAnn && lastTap.id === hitAnn.id && evt.timeStamp - lastTap.t < 450;
  lastTap = { id: hitAnn?.id, t: evt.timeStamp };
  if (isText(hitAnn) && (dbl || S.tool === 'text' || S.tool === 'note')) {
    S.selAnn = hitAnn.id;
    openEditor(hitAnn);
    return;
  }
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
  if (S.tool === 'retext') {
    retextAt(u, v);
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
    if (g.fixed) {
      const [fx, fy] = g.fixed;
      let w = u - fx, h = v - fy;
      if (g.ratio) {
        // 画像は縦横比を保つ（大きいほうの動きに合わせる）
        const wp = Math.abs(w) * W, hp = Math.abs(h) * H;
        if (wp / g.ratio > hp) h = Math.sign(h || 1) * (wp / g.ratio) / H;
        else w = Math.sign(w || 1) * (hp * g.ratio) / W;
      }
      // 小さくなりすぎず、ページからはみ出さないようにする
      const minW = 12 / W, minH = 12 / H;
      if (Math.abs(w) < minW) w = Math.sign(w || 1) * minW;
      if (Math.abs(h) < minH) h = Math.sign(h || 1) * minH;
      const maxW = w > 0 ? 1 - fx : fx, maxH = h > 0 ? 1 - fy : fy;
      let k = Math.min(1, maxW / Math.abs(w), maxH / Math.abs(h));
      if (!g.ratio) { w = Math.sign(w) * Math.min(Math.abs(w), maxW); h = Math.sign(h) * Math.min(Math.abs(h), maxH); k = 1; }
      Object.assign(g.a, { x: fx, y: fy, w: w * k, h: h * k });
    } else if (g.handle === 'p1') { g.a.x1 = u; g.a.y1 = v; }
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
  editor.value = a.text;
  editor.className = `text-editor ${a.type}`;
  editor.hidden = false;
  placeEditor();
  drawOverlay();
  editor.focus();
  editor.select();
}
// 拡大縮小しても入力欄が文字の位置からずれないように、描き直しのたびに合わせる
function placeEditor() {
  const a = editing.ann;
  const z = S.zoom;
  const size = (a.size || 12) * z;
  editor.style.fontSize = `${size}px`;
  editor.style.lineHeight = String(LINE_H);
  editor.style.fontFamily = fontOf(a);
  editor.style.color = a.type === 'note' ? '#111' : a.color;
  editor.style.left = `${a.x * view.W + (a.type === 'note' ? 14 * z : 0)}px`;
  editor.style.top = `${a.y * view.H - (a.type === 'note' ? size * LINE_H * 0.5 : 0)}px`;
  autosize();
}
function autosize() {
  editor.style.height = 'auto';
  editor.style.width = 'auto';
  editor.style.height = `${editor.scrollHeight}px`;
  editor.style.width = `${Math.max(80, editor.scrollWidth + 8)}px`;
}
function closeEditor(save) {
  if (!editing) return;
  const { ann, isNew, committed } = editing;
  editing = null;
  editor.hidden = true;
  const text = editor.value.replace(/\s+$/, '');
  if (save && text !== ann.text) {
    const item = curItem();
    if (!committed) commit();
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
  // Esc でも入力した内容は残す（空なら何も追加しない）
  if (e.key === 'Escape') { e.preventDefault(); closeEditor(true); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); closeEditor(true); exportPdf(); }
});
editor.addEventListener('blur', () => closeEditor(true));

/* ---------- PDFにもともとある文字を書き換える ---------- */
// クリックした行を白で隠し、同じ位置・大きさの文字を置いて、その場で書き換えられるようにする
const lineCache = new Map(); // `${key}:${rot}` -> 行の一覧（画面上の割合）
async function textLines(item) {
  const ck = `${item.key}:${item.rot}`;
  if (lineCache.has(ck)) return lineCache.get(ck);
  if (item.flowOf) return [];
  const pdfPage = await getPage(item);
  const vp = pdfPage.getViewport({ scale: 1, rotation: pageRot(pdfPage, item) });
  const lines = await pageLines(pdfPage, vp);
  const W = vp.width, H = vp.height;
  const res = lines.map((l) => ({
    u: l.x1 / W, v: l.y1 / H, w: (l.x2 - l.x1) / W, h: (l.y2 - l.y1) / H,
    str: l.str, size: Math.round(l.size * 10) / 10, font: l.font, W, H,
  }));
  lineCache.set(ck, res);
  return res;
}

// ページの中の横書きの文字を、行ごとにまとめて返す（座標は vp の画面座標）
async function pageLines(pdfPage, vp) {
  const tc = await pdfPage.getTextContent();
  const runs = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    // 画面上（回転を反映した座標）で横書きになっている文字だけを対象にする
    const [a, b, c, d, e, f] = pdfjs.Util.transform(vp.transform, it.transform);
    if (!(a > 0) || Math.abs(b) > 0.02 * a || Math.abs(c) > 0.02 * a) continue;
    const size = Math.abs(d) || it.height;
    if (!size) continue;
    const x1 = e, x2 = e + it.width;
    const y1 = f - size * 0.88, y2 = f + size * 0.22;
    const style = tc.styles[it.fontName] || {};
    const fam = `${style.fontFamily || ''} ${it.fontName || ''}`.toLowerCase();
    const font = /mono|courier/.test(fam) ? 'mono' : /serif|mincho|times|roman|明朝/.test(fam) && !/sans/.test(fam) ? 'serif' : 'sans';
    runs.push({ x1, y1, x2, y2, str: it.str, size, font, fontName: it.fontName, base: f });
  }
  // 同じ高さに並んでいて間が近い断片は、1行にまとめる
  runs.sort((p, q) => (Math.abs(p.y1 - q.y1) > p.size * 0.3 ? p.y1 - q.y1 : p.x1 - q.x1));
  const lines = [];
  for (const r of runs) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y1 - r.y1) < r.size * 0.3 && r.x1 - last.x2 < r.size * 1.2 && r.x1 >= last.x1) {
      const gap = r.x1 - last.x2 > r.size * 0.25 && !/\s$/.test(last.str) ? ' ' : '';
      last.str += gap + r.str;
      last.x2 = Math.max(last.x2, r.x2);
      last.y1 = Math.min(last.y1, r.y1);
      last.y2 = Math.max(last.y2, r.y2);
      last.size = Math.max(last.size, r.size);
    } else lines.push({ ...r });
  }
  return lines;
}

function lineAt(lines, u, v) {
  const pad = 0.004;
  return lines.find((l) => u >= l.u - pad && u <= l.u + l.w + pad && v >= l.v - pad && v <= l.v + l.h + pad);
}

async function retextAt(u, v) {
  const item = curItem();
  if (item.flowOf) return say('ブロック編集のページは「ブロック」ツール（B）で、段落をそのまま直せます');
  const lines = await textLines(item);
  const line = lineAt(lines, u, v);
  if (!line) {
    say(lines.length ? '書き換えたい文字の行をクリックしてください' : 'このページには書き換えられる横書きの文字が見つかりません（画像の文字や、横向きに表示している文字は直せません）');
    return;
  }
  commit();
  const padU = 1.5 / line.W, padV = 1 / line.H;
  item.anns.push({ id: `a${uid++}`, type: 'white', x: line.u - padU, y: line.v - padV, w: line.w + padU * 2, h: line.h + padV * 2, color: '#ffffff' });
  // 文字の行の真ん中と、置く文字の1行目の真ん中をそろえる
  const centerV = line.v + line.h / 2;
  const text = {
    id: `a${uid++}`, type: 'text', text: line.str, color: '#000000', size: line.size, font: line.font,
    x: line.u, y: centerV - (0.5 * LINE_H * line.size) / line.H,
  };
  item.anns.push(text);
  S.selAnn = text.id;
  refreshThumbBadge();
  scheduleSave();
  openEditor(text);
  if (editing) {
    editing.committed = true;
    editor.setSelectionRange(editor.value.length, editor.value.length);
  }
}

// 文字を直すツールのときは、カーソルの下の行を枠で示す
overlay.addEventListener('pointermove', async (evt) => {
  if (S.tool !== 'retext' || gesture || editing || !S.pages.length) return;
  const item = curItem();
  const lines = lineCache.get(`${item.key}:${item.rot}`) || (await textLines(item));
  const { u, v } = svgPoint(evt);
  const l = lineAt(lines, u, v);
  overlay.querySelector('.retext-hover')?.remove();
  if (!l) return;
  overlay.append(el('rect', {
    class: 'retext-hover', x: l.u * view.W - 2, y: l.v * view.H - 2, width: l.w * view.W + 4, height: l.h * view.H + 4, rx: 3,
  }));
});
overlay.addEventListener('pointerleave', () => overlay.querySelector('.retext-hover')?.remove());

/* ---------- ブロック編集（段落・画像ごとに直す・並べ替える） ---------- */
// ページを「ブロック」（段落の文字、または画像）の並びに置き換える。
// ブロックは上から順に流し込み、入りきらない分は次のページに送る（ページは自動で増える・減る）。
// 位置・大きさはすべて pt。ブロック編集のページは { flowOf: 文書id, part: 何枚目か } を持つ
const flowOf = (item) => (item?.flowOf ? S.flows[item.flowOf] : null);
const blockFont = (b, px) => `${b.bold ? 700 : 400} ${px}px ${FONTS[b.font] || TEXT_FONT}`;
const measureCtx = document.createElement('canvas').getContext('2d');
function textW(b, s) {
  measureCtx.font = blockFont(b, 100);
  return (measureCtx.measureText(s).width * b.size) / 100;
}
// 行の頭に来てはいけない文字（句読点・閉じかっこ・小さい文字など）
const NO_START = new Set([...'、。，．,.)）」』】〉》〕］｝!?！？・：；:;ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々']);
const TOKEN_RE = /[^\s　-ヿ㐀-鿿豈-﫿＀-￯]+\s*|\s+|[\s\S]/gu;
const wrapCache = new Map();
// 段落を幅に合わせて折り返す。各行は { s: 文字, start: 段落の中での位置 }
function wrapBlock(b) {
  const key = `${blockFont(b, 100)}|${b.w}|${b.size}|${b.text}`;
  const hit = wrapCache.get(key);
  if (hit) return hit;
  if (wrapCache.size > 3000) wrapCache.clear();
  const width = (s) => textW(b, s);
  const out = [];
  let offset = 0;
  for (const para of b.text.split('\n')) {
    let line = '', start = offset, pos = offset;
    for (const tok of para.match(TOKEN_RE) || []) {
      const fits = width(line + tok.trimEnd()) <= b.w + 0.01;
      if (!line || fits || NO_START.has(tok[0])) {
        if (!line && !fits && tok.length > 1 && tok.trim()) {
          // 1語で幅を超えるときは文字の途中で折る
          for (const ch of tok) {
            if (line && width(line + ch) > b.w) { out.push({ s: line, start }); start = pos; line = ''; }
            line += ch;
            pos += ch.length;
          }
          continue;
        }
        line += tok;
      } else if (!tok.trim()) {
        // 折り返しの位置の空白は次の行の頭に持ち越さない
        out.push({ s: line, start });
        line = '';
        start = pos + tok.length;
      } else {
        out.push({ s: line, start });
        line = tok;
        start = pos;
      }
      pos += tok.length;
    }
    out.push({ s: line, start });
    offset += para.length + 1;
  }
  wrapCache.set(key, out);
  return out;
}
const lineX = (b, s) => (b.align === 'center' ? b.x + (b.w - textW(b, s)) / 2 : b.align === 'right' ? b.x + b.w - textW(b, s) : b.x);

// ブロックをページに流し込む。戻り値はページごとの [{ b, y, h, from, to, lines }]
function flowLayout(f) {
  const bottom = f.H - f.m.b;
  const parts = [[]];
  let y = f.m.t;
  const newPage = () => { parts.push([]); y = f.m.t; };
  f.blocks.forEach((b, bi) => {
    const page = () => parts[parts.length - 1];
    if (b.breakBefore && page().length) newPage();
    // ページの頭では前との間をあけない（文書の最初のブロックだけは元の余白を残す）
    let gap = page().length || bi === 0 ? b.gap || 0 : 0;
    if (b.type === 'img') {
      if (y + gap + b.h > bottom + 0.5 && page().length) { newPage(); gap = 0; }
      page().push({ b, y: y + gap, h: b.h });
      y += gap + b.h;
      return;
    }
    const lines = wrapBlock(b);
    const lh = b.size * b.lh;
    let i = 0;
    while (i < lines.length) {
      const y0 = y + gap;
      let fit = Math.floor((bottom - y0 + 0.5) / lh);
      if (fit <= 0 && page().length) { newPage(); gap = 0; continue; }
      fit = Math.max(1, fit);
      const n = Math.min(fit, lines.length - i);
      page().push({ b, y: y0, h: n * lh, from: i, to: i + n, lines });
      y = y0 + n * lh;
      i += n;
      gap = 0;
      if (i < lines.length) newPage();
    }
  });
  return parts;
}

const imgCache = new Map();
function assetImg(id) {
  if (!imgCache.has(id)) imgCache.set(id, loadImg(S.assets[id]));
  return imgCache.get(id);
}

function drawTextFrag(ctx, fr, scale) {
  const b = fr.b;
  const lh = b.size * b.lh;
  ctx.font = blockFont(b, b.size * scale);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = b.color || '#000000';
  for (let i = fr.from; i < fr.to; i++) {
    const s = fr.lines[i].s.replace(/\s+$/, '');
    ctx.fillText(s, lineX(b, s) * scale, (fr.y + (i - fr.from + 0.5) * lh) * scale);
  }
}

// 添削で変わった部分の位置（pt）。文字が消えただけのところは細い印にする
function markRects(item) {
  const f = flowOf(item);
  if (!f?.marks?.length) return [];
  const res = [];
  for (const fr of flowLayout(f)[item.part] || []) {
    const b = fr.b;
    if (b.type !== 'text') continue;
    const lh = b.size * b.lh;
    for (const m of f.marks) {
      if (m.bid !== b.id) continue;
      for (let i = fr.from; i < fr.to; i++) {
        const L = fr.lines[i];
        const ls = L.start, le = L.start + L.s.length;
        const x0 = lineX(b, L.s.replace(/\s+$/, ''));
        const yTop = fr.y + (i - fr.from) * lh + (lh - b.size * 1.2) / 2;
        if (m.start === m.end) {
          if (m.start >= ls && m.start <= le && !(m.start === le && i + 1 < fr.to && fr.lines[i + 1].start === le)) {
            res.push({ m, x: x0 + textW(b, L.s.slice(0, m.start - ls)) - 1, y: yTop, w: 2, h: b.size * 1.2, del: true });
          }
          continue;
        }
        const s0 = Math.max(m.start, ls), e0 = Math.min(m.end, le);
        if (s0 >= e0) continue;
        const x = x0 + textW(b, L.s.slice(0, s0 - ls));
        res.push({ m, x, y: yTop, w: Math.max(2, textW(b, L.s.slice(s0 - ls, e0 - ls))), h: b.size * 1.2 });
      }
    }
  }
  return res;
}
const VCOLORS = ['#f59e0b', '#3b82f6', '#a855f7', '#10b981', '#ef4444', '#0ea5e9'];
const markColor = (f, m) => f.versions?.[m.ver]?.color || VCOLORS[0];

function paintMarks(ctx, item, scale) {
  const f = flowOf(item);
  for (const r of markRects(item)) {
    const c = markColor(f, r.m);
    ctx.globalAlpha = r.del ? 0.9 : 0.25;
    ctx.fillStyle = c;
    ctx.fillRect(r.x * scale, r.y * scale, r.w * scale, r.h * scale);
    ctx.globalAlpha = 1;
    if (!r.del) ctx.fillRect(r.x * scale, (r.y + r.h - 1.2) * scale, r.w * scale, 1.2 * scale);
  }
}

// ブロック編集のページを pdf.js のページと同じ形で扱えるようにする
function flowPage(item, opts = {}) {
  const f = flowOf(item);
  const base = blankPage({ w: f.W, h: f.H });
  return {
    ...base,
    render({ canvasContext: ctx, viewport }) {
      let stop = false;
      const promise = (async () => {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, viewport.width, viewport.height);
        const scale = viewport.width / f.W;
        if (opts.marks) paintMarks(ctx, item, scale);
        for (const fr of flowLayout(f)[item.part] || []) {
          if (fr.b.id === opts.skip) continue;
          if (fr.b.type === 'img') {
            const img = await assetImg(fr.b.src).catch(() => null);
            if (stop) break;
            if (img) ctx.drawImage(img, fr.b.x * scale, fr.y * scale, fr.b.w * scale, fr.b.h * scale);
          } else drawTextFrag(ctx, fr, scale);
        }
        if (stop) {
          const e = new Error('cancelled');
          e.name = 'RenderingCancelledException';
          throw e;
        }
      })();
      return { promise, cancel() { stop = true; } };
    },
    getTextContent: async () => ({
      items: (flowLayout(f)[item.part] || []).filter((fr) => fr.b.type === 'text')
        .map((fr) => ({ str: fr.lines.slice(fr.from, fr.to).map((l) => l.s).join('') })),
    }),
  };
}

// 流し込んだ結果に合わせて、ページの枚数を増やしたり減らしたりする
function syncFlowPages(id) {
  const f = S.flows[id];
  const n = Math.max(1, flowLayout(f).length);
  const curKey = curItem()?.key;
  let changed = false;
  for (let k = S.pages.length - 1; k >= 0; k--) {
    const p = S.pages[k];
    if (p.flowOf === id && p.part >= n) {
      S.pages.splice(k, 1);
      S.selected.delete(p.key);
      changed = true;
    }
  }
  for (let part = 0; part < n; part++) {
    if (S.pages.some((p) => p.flowOf === id && p.part === part)) continue;
    const prev = S.pages.findIndex((p) => p.flowOf === id && p.part === part - 1);
    S.pages.splice(prev + 1, 0, { key: `${id}-p${uid++}`, flowOf: id, part, blank: { w: f.W, h: f.H }, rot: 0, anns: [] });
    changed = true;
  }
  const ci = S.pages.findIndex((p) => p.key === curKey);
  S.cur = ci >= 0 ? ci : Math.max(0, Math.min(S.cur, S.pages.length - 1));
  for (const p of S.pages) if (p.flowOf === id) thumbCache.delete(p.key);
  return changed;
}

let thumbTimer = 0;
function refreshFlowThumbs(id) {
  window.clearTimeout(thumbTimer);
  thumbTimer = window.setTimeout(() => {
    document.querySelectorAll('#thumbList li').forEach((li) => {
      const item = S.pages.find((p) => p.key === li.dataset.key);
      if (item?.flowOf === id) { thumbCache.delete(item.key); renderThumb(li, item).catch(() => {}); }
    });
  }, 250);
}

// 変更のあとに呼ぶ。ページ数が変わったときだけ一覧も作り直す
async function refreshFlow(f, save = true) {
  if (syncFlowPages(f.id)) await renderAll();
  else await render();
  refreshFlowThumbs(f.id);
  renderAiPanel();
  if (save) scheduleSave();
}

/* ----- PDFのページをブロックに分ける ----- */
const colorDist = (a, b) => {
  const p = parseInt(a.slice(1), 16), q = parseInt(b.slice(1), 16);
  return Math.abs((p >> 16) - (q >> 16)) + Math.abs(((p >> 8) & 255) - ((q >> 8) & 255)) + Math.abs((p & 255) - (q & 255));
};
const BULLET = /^([・•●○■□◆◇▶►※＊*\-–—]|\d+[.)．、]|[(（]\d+[)）]|[①-⑳])/;
const median = (xs) => { const a = [...xs].sort((p, q) => p - q); return a[Math.floor(a.length / 2)]; };

async function analyzePage(item) {
  const pdfPage = await getPage(item);
  const R = pageRot(pdfPage, item);
  const vp1 = pdfPage.getViewport({ scale: 1, rotation: R });
  const W = vp1.width, H = vp1.height;
  const k = 3; // 色を拾ったり画像として切り出したりするための解像度
  const vp = pdfPage.getViewport({ scale: k, rotation: R });
  const c = document.createElement('canvas');
  c.width = Math.ceil(vp.width);
  c.height = Math.ceil(vp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
  const PW = c.width, PH = c.height;
  const px = ctx.getImageData(0, 0, PW, PH).data;
  const lines = item.blank ? [] : await pageLines(pdfPage, vp1);

  for (const l of lines) {
    // 行の中でいちばん濃い点の色を、その行の文字の色とみなす
    let best = -1, col = '#000000';
    for (let y = Math.max(0, Math.floor(l.y1 * k)); y < Math.min(PH, Math.ceil(l.y2 * k)); y++) {
      for (let x = Math.max(0, Math.floor(l.x1 * k)); x < Math.min(PW, Math.ceil(l.x2 * k)); x++) {
        const p = (y * PW + x) * 4;
        const d = 765 - px[p] - px[p + 1] - px[p + 2];
        if (d > best) { best = d; col = `#${((1 << 24) | (px[p] << 16) | (px[p + 1] << 8) | px[p + 2]).toString(16).slice(1)}`; }
      }
    }
    l.color = best > 600 ? '#000000' : col;
    let name = '';
    try { name = pdfPage.commonObjs.get(l.fontName)?.name || ''; } catch { /* 読み込まれていないフォント */ }
    l.bold = /bold|black|heavy|semibold|demi|w[6-9]\b/i.test(name);
  }

  lines.sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1);
  // 同じ高さに横並びの行がある部分（表・段組み）は、文字の流し込みができないので画像にする
  for (const l of lines) {
    l.side = lines.some((o) => o !== l
      && Math.min(l.y2, o.y2) - Math.max(l.y1, o.y1) > 0.5 * Math.min(l.y2 - l.y1, o.y2 - o.y1)
      && (o.x2 < l.x1 - 1 || o.x1 > l.x2 + 1));
  }
  const groups = [];
  for (const l of lines) {
    const g = groups[groups.length - 1];
    const last = g?.lines[g.lines.length - 1];
    const ok = g && !l.side && !g.side && l.font === last.font && l.bold === last.bold
      && Math.abs(l.size - last.size) <= last.size * 0.12 && colorDist(l.color, last.color) < 90
      && l.y1 - last.y2 < last.size * 0.9 && l.y1 >= last.y1 + last.size * 0.5
      && l.x1 < g.x2 && l.x2 > g.x1;
    if (ok) {
      g.lines.push(l);
      g.x1 = Math.min(g.x1, l.x1);
      g.x2 = Math.max(g.x2, l.x2);
      g.y2 = Math.max(g.y2, l.y2);
    } else groups.push({ lines: [l], x1: l.x1, x2: l.x2, y1: l.y1, y2: l.y2, side: l.side });
  }
  const flat = lines.filter((l) => !l.side);
  const cl = flat.length ? Math.min(...flat.map((l) => l.x1)) : W * 0.1;
  const cr = flat.length ? Math.max(...flat.map((l) => l.x2)) : W * 0.9;
  const cc = (cl + cr) / 2;

  // 文字の囲み以外に描かれているもの（図・罫線・写真）を行ごとに数える
  const mask = new Uint8Array(PW * PH);
  for (const l of lines) {
    for (let y = Math.max(0, Math.floor((l.y1 - 1) * k)); y < Math.min(PH, Math.ceil((l.y2 + 1) * k)); y++) {
      mask.fill(1, y * PW + Math.max(0, Math.floor((l.x1 - 1.5) * k)), y * PW + Math.min(PW, Math.ceil((l.x2 + 1.5) * k)));
    }
  }
  const rowCnt = new Uint32Array(PH), rowMin = new Int32Array(PH).fill(PW), rowMax = new Int32Array(PH).fill(-1);
  for (let y = 0; y < PH; y++) {
    for (let x = 0; x < PW; x++) {
      const i = y * PW + x;
      if (mask[i]) continue;
      const p = i * 4;
      if (px[p] < 232 || px[p + 1] < 232 || px[p + 2] < 232) {
        rowCnt[y]++;
        if (x < rowMin[y]) rowMin[y] = x;
        if (x > rowMax[y]) rowMax[y] = x;
      }
    }
  }
  // 文字の段落の横に図などが多くあるときは、その段落も画像にする
  for (const g of groups) {
    let n = 0;
    for (let y = Math.floor(g.y1 * k); y < Math.min(PH, Math.ceil(g.y2 * k)); y++) n += rowCnt[y];
    const area = (g.y2 - g.y1) * k * (cr - cl + 1) * k;
    if (g.side || n > area * 0.08) g.complex = true;
  }
  const regions = [];
  const clearRows = () => {
    for (const g of groups) {
      if (g.complex) continue;
      for (let y = Math.max(0, Math.floor(g.y1 * k)); y < Math.min(PH, Math.ceil(g.y2 * k)); y++) rowCnt[y] = 0;
    }
  };
  clearRows();
  let seg = null;
  const gapRows = 4 * k;
  for (let y = 0; y <= PH; y++) {
    const ink = y < PH && rowCnt[y] > 1;
    if (ink) {
      if (seg && y - seg.y2 <= gapRows) { seg.y2 = y + 1; seg.x1 = Math.min(seg.x1, rowMin[y]); seg.x2 = Math.max(seg.x2, rowMax[y] + 1); }
      else { if (seg) regions.push(seg); seg = { y1: y, y2: y + 1, x1: rowMin[y], x2: rowMax[y] + 1 }; }
    }
  }
  if (seg) regions.push(seg);
  let regs = regions.map((r) => ({ y1: r.y1 / k, y2: r.y2 / k, x1: r.x1 / k, x2: r.x2 / k }))
    .filter((r) => r.y2 - r.y1 > 0.6 || r.x2 - r.x1 > 3);
  for (const g of groups) if (g.complex) regs.push({ y1: g.y1, y2: g.y2, x1: g.x1, x2: g.x2, groups: [g] });
  // 重なる部分をまとめ、重なった段落も取り込む
  for (let again = true; again;) {
    again = false;
    regs.sort((a, b) => a.y1 - b.y1);
    const merged = [];
    for (const r of regs) {
      const m = merged[merged.length - 1];
      if (m && r.y1 <= m.y2 + 1) {
        m.y2 = Math.max(m.y2, r.y2); m.x1 = Math.min(m.x1, r.x1); m.x2 = Math.max(m.x2, r.x2);
      } else merged.push({ ...r });
    }
    regs = merged;
    for (const g of groups) {
      if (g.complex) continue;
      if (regs.some((r) => g.y1 < r.y2 - 0.5 && g.y2 > r.y1 + 0.5)) {
        g.complex = true;
        regs.push({ y1: g.y1, y2: g.y2, x1: g.x1, x2: g.x2 });
        again = true;
      }
    }
  }

  const blocks = [];
  for (const r of regs) {
    const x1 = Math.max(0, r.x1 - 2), x2 = Math.min(W, r.x2 + 2);
    const y1 = Math.max(0, r.y1 - 2), y2 = Math.min(H, r.y2 + 2);
    const cc2 = document.createElement('canvas');
    cc2.width = Math.max(1, Math.round((x2 - x1) * k));
    cc2.height = Math.max(1, Math.round((y2 - y1) * k));
    cc2.getContext('2d').drawImage(c, Math.round(x1 * k), Math.round(y1 * k), cc2.width, cc2.height, 0, 0, cc2.width, cc2.height);
    let url = cc2.toDataURL('image/png');
    if (url.length > 1.5e6) url = cc2.toDataURL('image/jpeg', 0.88);
    const src = `img${uid++}`;
    S.assets[src] = url;
    blocks.push({ id: `b${uid++}`, type: 'img', src, x: x1, w: x2 - x1, h: y2 - y1, top: y1, bottom: y2 });
  }

  const join = (a, b) => (/[A-Za-z0-9,.;:!?)'"]$/.test(a) && /^[A-Za-z0-9("']/.test(b) ? `${a} ${b}` : a + b);
  for (const g of groups) {
    if (g.complex) continue;
    const base = g.lines.map((l) => l.base);
    const pitch = g.lines.length > 1 ? median(base.slice(1).map((v, i) => v - base[i])) : 0;
    const size = median(g.lines.map((l) => l.size));
    const lh = pitch ? Math.max(1.05, Math.min(2.6, pitch / size)) : 1.5;
    // 行の終わりが早い・箇条書き・字下げのところで段落を分ける
    const pieces = [[g.lines[0]]];
    for (let i = 1; i < g.lines.length; i++) {
      const prev = g.lines[i - 1], l = g.lines[i];
      const hard = prev.x2 < g.x2 - prev.size * 1.5 || BULLET.test(l.str.trim()) || l.x1 > g.x1 + l.size * 0.8;
      if (hard) pieces.push([l]);
      else pieces[pieces.length - 1].push(l);
    }
    for (const ls of pieces) {
      const first = ls[0];
      let x = Math.min(...ls.map((l) => l.x1));
      if (ls.length > 1) x = Math.min(...ls.slice(1).map((l) => l.x1));
      let text = ls.map((l) => l.str.trim()).reduce((a, b) => join(a, b));
      if (ls.length > 1 && first.x1 > x + size * 0.6 && /^[^\x00-\x7f]/.test(text)) text = `　${text}`;
      const b = { id: `b${uid++}`, type: 'text', text, size: Math.round(size * 10) / 10, font: first.font, bold: first.bold, color: first.color, lh, align: 'left' };
      const centered = ls.every((l) => Math.abs((l.x1 + l.x2) / 2 - cc) < 4) && Math.min(...ls.map((l) => l.x1)) > cl + size * 2;
      const right = ls.every((l) => Math.abs(l.x2 - cr) < 3) && Math.min(...ls.map((l) => l.x1)) > cc;
      if (centered || right) { b.align = centered ? 'center' : 'right'; b.x = cl; b.w = cr - cl; }
      else { b.x = x; b.w = cr - x; }
      // 画面のフォントのほうが幅が広いとき、元の行が余計に折り返さないよう枠を少し広げる
      const need = Math.max(...ls.map((l) => textW(b, l.str.trim()))) + 1;
      if (b.w < need) b.w = Math.min(need, W - 4 - b.x);
      b.top = (first.base - size * 0.35) - (lh * size) / 2;
      b.bottom = b.top + wrapBlock(b).length * lh * size;
      blocks.push(b);
    }
  }
  blocks.sort((a, b) => a.top - b.top);
  return { W, H, blocks, cl, cr };
}

// indices のページをブロック編集にする。同じ大きさで続くページは1つの流れにまとめる
async function convertToFlow(indices) {
  closeEditor(true);
  indices = indices.filter((i) => !S.pages[i].flowOf).sort((a, b) => a - b);
  if (!indices.length) return;
  setSaved('ブロックに分けています…');
  const results = [];
  for (const i of indices) results.push({ i, item: S.pages[i], r: await analyzePage(S.pages[i]) });
  commit();
  const chains = [];
  for (const x of results) {
    const c = chains[chains.length - 1];
    const prev = c?.[c.length - 1];
    if (prev && prev.i + 1 === x.i && Math.abs(prev.r.W - x.r.W) < 1 && Math.abs(prev.r.H - x.r.H) < 1) c.push(x);
    else chains.push([x]);
  }
  const curKey = curItem().key;
  let newCur = null;
  for (const chain of chains) {
    const { W, H } = chain[0].r;
    const all = chain.flatMap((x) => x.r.blocks);
    const tops = chain.filter((x) => x.r.blocks.length).map((x) => x.r.blocks[0].top);
    const bots = chain.filter((x) => x.r.blocks.length).map((x) => H - Math.max(...x.r.blocks.map((b) => b.bottom)));
    const clamp = (v) => Math.max(18, Math.min(H * 0.3, v));
    const m = { t: clamp(tops.length ? Math.min(...tops) : 56), b: clamp(bots.length ? Math.min(...bots) : 56) };
    const cls = chain.filter((x) => x.r.blocks.length);
    const left = cls.length ? Math.min(...cls.map((x) => x.r.cl)) : 56;
    const right = cls.length ? Math.max(...cls.map((x) => x.r.cr)) : W - 56;
    const f = { id: `f${uid++}`, W, H, m, left, right, blocks: [], marks: [], versions: [], src: chain.map((x) => structuredClone(x.item)) };
    chain.forEach((x, pi) => {
      let prevBottom = m.t;
      x.r.blocks.forEach((b, j) => {
        b.gap = Math.max(0, Math.min(H / 2, b.top - prevBottom));
        if (j === 0 && pi > 0) {
          b.gap = 0;
          // 前のページの下が大きく空いていたら、元どおりページを分ける
          const pb = chain[pi - 1].r.blocks;
          const free = pb.length ? H - m.b - Math.max(...pb.map((q) => q.bottom)) : H;
          if (free > H * 0.25) b.breakBefore = true;
        }
        prevBottom = b.bottom;
        delete b.top;
        delete b.bottom;
        f.blocks.push(b);
      });
    });
    if (!all.length) f.blocks = [];
    // 画面のフォントで少し長くなって、元より1ページ増えてしまうときは、下の余白を少し詰める
    while (flowLayout(f).length > chain.length && f.m.b > 4) f.m.b -= 1;
    S.flows[f.id] = f;
    // 元のページを取り除き、その場所にブロック編集のページを入れる
    const at = S.pages.indexOf(chain[0].item);
    const keys = new Set(chain.map((x) => x.item.key));
    S.pages = S.pages.filter((p) => !keys.has(p.key));
    S.pages.splice(at, 0, { key: `${f.id}-p${uid++}`, flowOf: f.id, part: 0, blank: { w: W, h: H }, rot: 0, anns: [] });
    if (keys.has(curKey)) newCur = f.id;
    syncFlowPages(f.id);
    // 元のページの書き込みは、同じ番目のページに残す
    chain.forEach((x, pi) => {
      const p = S.pages.find((q) => q.flowOf === f.id && q.part === pi);
      if (p) p.anns = x.item.anns;
    });
  }
  if (newCur) S.cur = S.pages.findIndex((p) => p.flowOf === newCur);
  else S.cur = Math.max(0, S.pages.findIndex((p) => p.key === curKey));
  S.selAnn = null;
  await renderAll();
  scheduleSave();
  setSaved('');
  say('ブロック編集にしました。ダブルクリックで直す・左の ⋮⋮ をドラッグで並べ替え');
}

async function revertFlow(id) {
  const f = S.flows[id];
  if (!f) return;
  if (flowEd) await closeFlowEditor(false);
  commit();
  const at = S.pages.findIndex((p) => p.flowOf === id);
  S.pages = S.pages.filter((p) => p.flowOf !== id);
  S.pages.splice(at, 0, ...structuredClone(f.src));
  delete S.flows[id];
  S.selBlock = null;
  S.cur = Math.max(0, Math.min(at, S.pages.length - 1));
  closeMarkPop();
  await renderAll();
  scheduleSave();
  say('ブロック編集をやめて、元のページに戻しました（⌘Z / Ctrl+Z でブロック編集に戻せます）');
}

async function deleteFlowPage(i) {
  const item = S.pages[i];
  const f = flowOf(item);
  if (flowEd) await closeFlowEditor(true);
  commit();
  const ids = new Set((flowLayout(f)[item.part] || []).map((fr) => fr.b.id));
  f.blocks = f.blocks.filter((b) => !ids.has(b.id));
  f.marks = (f.marks || []).filter((m) => !ids.has(m.bid));
  if (!f.blocks.length && S.pages.some((p) => p.flowOf !== f.id)) {
    S.pages = S.pages.filter((p) => p.flowOf !== f.id);
    delete S.flows[f.id];
    S.cur = Math.max(0, Math.min(i, S.pages.length - 1));
  } else syncFlowPages(f.id);
  await renderAll();
  scheduleSave();
  say(`${i + 1}ページ目のブロックを削除（⌘Z / Ctrl+Z で元に戻せます）`);
}

/* ----- ブロックの操作 ----- */
const selectedBlock = () => {
  const f = flowOf(curItem());
  return f && S.selBlock ? f.blocks.find((b) => b.id === S.selBlock) : null;
};

function newTextBlock(f, ref) {
  const t = ref?.type === 'text' ? ref : [...f.blocks].reverse().find((b) => b.type === 'text');
  const left = f.left ?? 56, right = f.right ?? f.W - 56;
  return {
    id: `b${uid++}`, type: 'text', text: '', size: t?.size || 12, font: t?.font || 'sans', bold: false,
    color: t?.color || '#1c2024', lh: t?.lh || 1.6, align: 'left',
    x: t && t.align === 'left' ? t.x : left, w: t && t.align === 'left' ? t.w : right - left, gap: ref ? Math.min(12, (t?.size || 12) * 0.5) : 0,
  };
}

async function addBlockAfter(id) {
  const f = flowOf(curItem());
  if (!f) return;
  if (flowEd) await closeFlowEditor(true);
  const i = id ? f.blocks.findIndex((b) => b.id === id) : f.blocks.length - 1;
  const ref = f.blocks[i];
  const b = newTextBlock(f, ref);
  const before = histState();
  f.blocks.splice(i + 1, 0, b);
  syncFlowPages(f.id);
  // 何も書かずに閉じたら、足したブロックは消える（そのときは記録も残さない）
  await openFlowEditor(b.id, { before, isNew: true });
}

async function deleteBlock(id) {
  const f = flowOf(curItem());
  if (!f) return;
  commit();
  f.blocks = f.blocks.filter((b) => b.id !== id);
  f.marks = (f.marks || []).filter((m) => m.bid !== id);
  if (S.selBlock === id) S.selBlock = null;
  closeMarkPop();
  await refreshFlow(f);
}

async function duplicateBlock(id) {
  const f = flowOf(curItem());
  const i = f?.blocks.findIndex((b) => b.id === id);
  if (!f || i < 0) return;
  commit();
  const copy = { ...structuredClone(f.blocks[i]), id: `b${uid++}`, breakBefore: false };
  f.blocks.splice(i + 1, 0, copy);
  S.selBlock = copy.id;
  await refreshFlow(f);
}

async function moveBlockTo(id, to) {
  const f = flowOf(curItem());
  const from = f?.blocks.findIndex((b) => b.id === id);
  if (!f || from < 0) return;
  if (from < to) to--;
  to = Math.max(0, Math.min(f.blocks.length - 1, to));
  if (to === from) return render();
  commit();
  const [b] = f.blocks.splice(from, 1);
  f.blocks.splice(to, 0, b);
  // 動かしたブロックが、前に入れたページ区切りを持っていかないようにする
  b.breakBefore = false;
  S.selBlock = id;
  // 動かした先のページを表示する
  const part = flowLayout(f).findIndex((p) => p.some((fr) => fr.b === b));
  syncFlowPages(f.id);
  const pi = S.pages.findIndex((p) => p.flowOf === f.id && p.part === part);
  if (pi >= 0) S.cur = pi;
  await refreshFlow(f);
}
const moveBlockBy = (id, d) => {
  const f = flowOf(curItem());
  const i = f?.blocks.findIndex((b) => b.id === id);
  if (i == null || i < 0) return;
  if (i + d < 0 || i + d >= f.blocks.length) return;
  moveBlockTo(id, d < 0 ? i + d : i + d + 1);
};

function applyBlockProp(prop, value) {
  const f = flowOf(curItem());
  const b = selectedBlock();
  if (prop === 'width' || (b.type === 'img')) return;
  commit();
  if (prop === 'color') b.color = value;
  if (prop === 'size') b.size = value;
  refreshFlow(f);
}

function syncBlockProps() {
  const b = selectedBlock();
  const color = b?.color || S.color;
  document.querySelectorAll('.swatch').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.color === color)));
  $('colorPick').value = /^#[0-9a-f]{6}$/i.test(color) ? color : '#000000';
  const sel = $('sizeSelect');
  if (b?.type === 'text') {
    const v = String(b.size);
    if (![...sel.options].some((o) => o.value === v)) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = `${v}pt`;
      sel.append(o);
    }
    sel.value = v;
  }
  $('deleteAnnBtn').disabled = !b;
  document.body.dataset.ctx = b ? (b.type === 'text' ? 'text' : 'image') : 'block';
}

// 画像・署名・はんこをブロックとして入れる
function insertImageBlock(src, pxW, pxH, widthPt) {
  const f = flowOf(curItem());
  const id = `img${uid++}`;
  S.assets[id] = src;
  let w = Math.min(widthPt, (f.right ?? f.W - 56) - (f.left ?? 56));
  let h = (w * pxH) / pxW;
  const maxH = (f.H - f.m.t - f.m.b) * 0.9;
  if (h > maxH) { h = maxH; w = (h * pxW) / pxH; }
  commit();
  const ref = selectedBlock();
  const i = ref ? f.blocks.indexOf(ref) : f.blocks.length - 1;
  const b = { id: `b${uid++}`, type: 'img', src: id, x: ref?.x ?? f.left ?? 56, w, h, gap: 8 };
  f.blocks.splice(i + 1, 0, b);
  S.selBlock = b.id;
  refreshFlow(f);
}

/* ----- ブロックの画面（選ぶ・ドラッグ・直す） ----- */
const flowLayer = $('flowLayer');
function blockBtn(icon, title, fn) {
  const b = iconBtn(icon, title, fn);
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  return b;
}
function drawFlowLayer() {
  const item = curItem();
  const on = S.pages.length > 0 && S.tool === 'block';
  flowLayer.hidden = !on;
  document.body.classList.toggle('flow-on', on);
  flowLayer.innerHTML = '';
  if (!on) return;
  const f = flowOf(item);
  const z = S.zoom;
  if (!f) {
    const card = document.createElement('div');
    card.className = 'flow-convert';
    card.innerHTML = `<svg class="fc-icon"><use href="#i-blocks"/></svg>
      <strong>このページをブロック編集にする</strong>
      <p>段落や画像を「ブロック」に分けて、Wordのように直接書き直せるようにします。文字を足すと枠が下に広がり、入りきらない分は次のページが自動で増えます。ブロックはドラッグで入れ替えられます。</p>
      <p class="sub">表・段組み・色のついた背景の部分は画像のブロックになります（その中の文字は直せません）。「…」メニューからいつでも元のページに戻せます。</p>
      <div class="fc-actions"><button type="button" class="btn primary" data-act="one">このページを変換</button><button type="button" class="btn" data-act="all">全ページを変換</button></div>`;
    card.querySelector('[data-act=one]').addEventListener('click', () => convertToFlow([S.cur]));
    card.querySelector('[data-act=all]').addEventListener('click', () => convertToFlow(S.pages.map((_, i) => i)));
    flowLayer.append(card);
    syncBlockProps();
    return;
  }
  const parts = flowLayout(f);
  const frags = parts[item.part] || [];
  for (const fr of frags) {
    const b = fr.b;
    const d = document.createElement('div');
    d.className = `fblock ${b.type}`;
    d.dataset.id = b.id;
    const x = b.type === 'img' ? b.x : b.x - 3;
    Object.assign(d.style, { left: `${x * z}px`, top: `${fr.y * z}px`, width: `${(b.type === 'img' ? b.w : b.w + 6) * z}px`, height: `${fr.h * z}px` });
    if (b.id === S.selBlock) d.classList.add('sel');
    if (flowEd?.b === b) d.classList.add('editing');
    const first = b.type === 'img' || fr.from === 0;
    if (!first) d.classList.add('cont');
    const grip = document.createElement('button');
    grip.type = 'button';
    grip.className = 'fgrip';
    grip.title = 'ドラッグで並べ替え';
    grip.setAttribute('aria-label', 'ドラッグで並べ替え');
    grip.innerHTML = '<svg><use href="#i-grip"/></svg>';
    d.append(grip);
    if (b.id === S.selBlock && first && flowEd?.b !== b) {
      const bar = document.createElement('div');
      bar.className = 'fbar';
      if (b.type === 'text') bar.append(blockBtn('text', '直す（Enter）', () => openFlowEditor(b.id)));
      bar.append(
        blockBtn('up', '前へ（Alt+↑）', () => moveBlockBy(b.id, -1)),
        blockBtn('down', '後ろへ（Alt+↓）', () => moveBlockBy(b.id, 1)),
        blockBtn('page-plus', 'この下に段落を足す', () => addBlockAfter(b.id)),
        blockBtn('copy', '複製（⌘D）', () => duplicateBlock(b.id)),
        blockBtn('trash', '削除（Delete）', () => deleteBlock(b.id)),
      );
      if (fr.y * z < 44) bar.classList.add('below');
      d.append(bar);
    }
    if (b.type === 'img' && b.id === S.selBlock) {
      const h = document.createElement('span');
      h.className = 'fresize';
      h.title = 'ドラッグで大きさを変える';
      d.append(h);
    }
    flowLayer.append(d);
  }
  for (const r of markRects(item)) {
    const m = document.createElement('button');
    m.type = 'button';
    m.className = 'fmark';
    m.dataset.mark = r.m.id;
    m.title = 'クリックで変更前と後を見る';
    Object.assign(m.style, { left: `${(r.x - (r.del ? 2 : 0)) * z}px`, top: `${r.y * z}px`, width: `${(r.w + (r.del ? 4 : 0)) * z}px`, height: `${r.h * z}px` });
    flowLayer.append(m);
  }
  if (item.part === parts.length - 1 && !flowEd) {
    const last = frags[frags.length - 1];
    const add = document.createElement('button');
    add.type = 'button';
    add.className = frags.length ? 'fadd' : 'fadd empty';
    add.innerHTML = `<svg><use href="#i-plus"/></svg><span>${frags.length ? '段落を足す' : 'クリックして文字を入力'}</span>`;
    const y = last ? last.y + last.h + 8 : f.m.t;
    Object.assign(add.style, { left: `${(f.left ?? 56) * z}px`, top: `${y * z}px` });
    add.addEventListener('click', () => addBlockAfter(last ? last.b.id : null));
    if (y + 20 < f.H) flowLayer.append(add);
  }
  syncBlockProps();
}

let fdrag = null;
let lastBlockTap = { id: null, t: 0 };
flowLayer.addEventListener('pointerdown', (e) => {
  if (e.button > 0) return;
  const mark = e.target.closest('.fmark');
  if (mark) { e.preventDefault(); openMarkPop(mark.dataset.mark, mark); return; }
  if (e.target.closest('.fbar, .flow-convert, .fadd')) return;
  const el = e.target.closest('.fblock');
  closeMarkPop();
  if (!el) {
    if (flowEd) closeFlowEditor(true);
    else if (S.selBlock) { S.selBlock = null; drawFlowLayer(); }
    return;
  }
  const f = flowOf(curItem());
  const b = f.blocks.find((x) => x.id === el.dataset.id);
  e.preventDefault();
  if (e.target.closest('.fresize')) {
    flowLayer.setPointerCapture(e.pointerId);
    fdrag = { kind: 'resize', b, f, x0: e.clientX, w0: b.w, ratio: b.h / b.w, before: histState() };
    return;
  }
  if (e.target.closest('.fgrip')) {
    flowLayer.setPointerCapture(e.pointerId);
    S.selBlock = b.id;
    fdrag = { kind: 'move', b, f, el, y0: e.clientY, moved: false };
    el.classList.add('dragging');
    return;
  }
  // 選んであるブロックをもう一度押す・ダブルクリックで直す
  const dbl = lastBlockTap.id === b.id && e.timeStamp - lastBlockTap.t < 450;
  lastBlockTap = { id: b.id, t: e.timeStamp };
  if (b.type === 'text' && (dbl || S.selBlock === b.id)) { openFlowEditor(b.id); return; }
  if (flowEd) closeFlowEditor(true);
  S.selBlock = b.id;
  drawFlowLayer();
  // そのままドラッグしても並べ替えられるようにする
  flowLayer.setPointerCapture(e.pointerId);
  fdrag = { kind: 'move', b, f, el: flowLayer.querySelector(`.fblock[data-id="${b.id}"]`), y0: e.clientY, moved: false, soft: true };
});
flowLayer.addEventListener('pointermove', (e) => {
  if (!fdrag) return;
  const z = S.zoom;
  if (fdrag.kind === 'resize') {
    const { b, f } = fdrag;
    const w = Math.max(16, Math.min(f.W - b.x - 4, fdrag.w0 + (e.clientX - fdrag.x0) / z));
    b.w = w;
    b.h = w * fdrag.ratio;
    fdrag.moved = true;
    syncFlowPages(f.id);
    render();
    return;
  }
  const dy = e.clientY - fdrag.y0;
  if (fdrag.soft && !fdrag.moved && Math.abs(dy) < 6) return;
  fdrag.moved = true;
  fdrag.el?.classList.add('dragging');
  if (fdrag.el) fdrag.el.style.transform = `translateY(${dy}px)`;
  // 落とす場所を線で示す
  const r = flowLayer.getBoundingClientRect();
  const y = (e.clientY - r.top) / z;
  const frags = (flowLayout(fdrag.f)[curItem().part] || []).filter((fr) => fr.b !== fdrag.b);
  let target = null, lineY = 0;
  for (const fr of frags) {
    if (y < fr.y + fr.h / 2) { target = fr.b; lineY = fr.y - 3; break; }
  }
  const lastFr = frags[frags.length - 1];
  if (!target && lastFr) lineY = lastFr.y + lastFr.h + 3;
  fdrag.target = target;
  fdrag.after = !target && lastFr ? lastFr.b : null;
  let line = flowLayer.querySelector('.fdrop');
  if (!line) { line = document.createElement('div'); line.className = 'fdrop'; flowLayer.append(line); }
  line.style.top = `${lineY * z}px`;
});
async function endFlowDrag() {
  const d = fdrag;
  fdrag = null;
  if (!d) return;
  if (d.kind === 'resize') {
    if (d.moved) { hist.undo.push(d.before); hist.redo = []; updateHistButtons(); }
    await refreshFlow(d.f);
    return;
  }
  if (!d.moved) { drawFlowLayer(); return; }
  const blocks = d.f.blocks;
  if (d.target) await moveBlockTo(d.b.id, blocks.indexOf(d.target));
  else if (d.after) await moveBlockTo(d.b.id, blocks.indexOf(d.after) + 1);
  else drawFlowLayer();
}
flowLayer.addEventListener('pointerup', endFlowDrag);
flowLayer.addEventListener('pointercancel', () => { fdrag = null; drawFlowLayer(); });

// 段落を直す：その場に入力欄を重ね、打つたびに枠の高さとページの流れを直す
const flowEditor = $('flowEditor');
let flowEd = null;
async function openFlowEditor(id, opts = {}) {
  const item = curItem();
  const f = flowOf(item);
  const b = f?.blocks.find((x) => x.id === id);
  if (!b || b.type !== 'text') return;
  if (flowEd) await closeFlowEditor(true);
  // 段落の始まりのページで直す
  const part = flowLayout(f).findIndex((p) => p.some((fr) => fr.b === b && fr.from === 0));
  const pi = S.pages.findIndex((p) => p.flowOf === f.id && p.part === part);
  if (pi >= 0) S.cur = pi;
  flowEd = { b, f, before: opts.before || histState(), orig: opts.isNew ? null : b.text };
  S.selBlock = b.id;
  closeMarkPop();
  flowEditor.value = b.text;
  flowEditor.hidden = false;
  await render();
  flowEditor.focus();
  const n = flowEditor.value.length;
  flowEditor.setSelectionRange(n, n);
}
function placeFlowEditor() {
  const { b, f } = flowEd;
  const fr = (flowLayout(f)[curItem().part] || []).find((x) => x.b === b && x.from === 0);
  if (!fr) { flowEditor.style.visibility = 'hidden'; return; }
  const z = S.zoom;
  Object.assign(flowEditor.style, {
    visibility: 'visible',
    left: `${b.x * z}px`, top: `${fr.y * z}px`, width: `${b.w * z + 1}px`,
    font: blockFont(b, b.size * z), lineHeight: String(b.lh), color: b.color || '#000', textAlign: b.align || 'left',
  });
  flowEditor.style.height = 'auto';
  flowEditor.style.height = `${Math.max(flowEditor.scrollHeight, b.size * b.lh * z)}px`;
}
let flowInputTimer = 0;
flowEditor.addEventListener('input', () => {
  if (!flowEd) return;
  const { b, f } = flowEd;
  b.text = flowEditor.value;
  // 手で直した段落の添削の印は、位置がずれるので外す
  if (f.marks?.some((m) => m.bid === b.id)) f.marks = f.marks.filter((m) => m.bid !== b.id);
  placeFlowEditor();
  window.clearTimeout(flowInputTimer);
  flowInputTimer = window.setTimeout(async () => {
    if (!flowEd) return;
    if (syncFlowPages(f.id)) await renderAll();
    else await render();
    refreshFlowThumbs(f.id);
  }, 60);
});
async function closeFlowEditor(save = true) {
  if (!flowEd) return;
  const { b, f, before, orig } = flowEd;
  flowEd = null;
  window.clearTimeout(flowInputTimer);
  flowEditor.hidden = true;
  b.text = save ? flowEditor.value.replace(/\s+$/, '') : orig ?? '';
  if (!b.text.trim()) {
    // 空になった段落は消す
    f.blocks = f.blocks.filter((x) => x !== b);
    f.marks = (f.marks || []).filter((m) => m.bid !== b.id);
    if (S.selBlock === b.id) S.selBlock = null;
  }
  if (b.text !== orig && !(orig === null && !b.text.trim())) {
    hist.undo.push(before);
    if (hist.undo.length > 100) hist.undo.shift();
    hist.redo = [];
    updateHistButtons();
  }
  if (S.flows[f.id]) await refreshFlow(f);
}
flowEditor.addEventListener('keydown', (e) => {
  e.stopPropagation();
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === 'Escape' || (mod && e.key === 'Enter')) { e.preventDefault(); closeFlowEditor(true); }
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); closeFlowEditor(true).then(exportPdf); }
});
flowEditor.addEventListener('blur', () => { if (flowEd) closeFlowEditor(true); });

/* ----- AIで添削（Claude） ----- */
const AI_MODES = {
  proofread: '誤字・表現の添削',
  structure: '構成の見直し',
  concise: '簡潔に',
  polite: 'ていねいに',
};
const markPop = $('markPop');
let popMark = null;
function findMark(id) {
  for (const f of Object.values(S.flows)) {
    const m = f.marks?.find((x) => x.id === id);
    if (m) return { f, m };
  }
  return null;
}
function openMarkPop(id, anchor) {
  const hit = findMark(id);
  if (!hit) return;
  const { f, m } = hit;
  popMark = id;
  const v = f.versions?.[m.ver];
  markPop.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'mp-head';
  head.innerHTML = '<span class="mp-dot"></span><span class="mp-ver"></span>';
  head.querySelector('.mp-dot').style.background = markColor(f, m);
  head.querySelector('.mp-ver').textContent = `${v ? `第${m.ver}版・${v.label}` : '添削'}`;
  const diff = document.createElement('div');
  diff.className = 'mp-diff';
  const del = document.createElement('del');
  del.textContent = m.before || '（なし）';
  const ins = document.createElement('ins');
  ins.textContent = m.after || '（削除）';
  diff.append(del, document.createTextNode(' → '), ins);
  const reason = document.createElement('p');
  reason.className = 'mp-reason';
  reason.textContent = m.reason || '';
  const acts = document.createElement('div');
  acts.className = 'mp-actions';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'btn small';
  back.textContent = '元に戻す';
  back.addEventListener('click', () => rejectMark(id));
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'btn small primary';
  ok.textContent = 'OK（印を消す）';
  ok.addEventListener('click', () => acceptMark(id));
  acts.append(back, ok);
  markPop.append(head, diff, reason, acts);
  markPop.hidden = false;
  const wrap = $('pageWrap').getBoundingClientRect();
  const r = anchor.getBoundingClientRect();
  const left = Math.max(4, Math.min(r.left - wrap.left, wrap.width - 300));
  markPop.style.left = `${left}px`;
  markPop.style.top = `${r.bottom - wrap.top + 8}px`;
}
function closeMarkPop() {
  popMark = null;
  if (markPop) markPop.hidden = true;
}
// 文字を置き換えて、同じ段落のほかの印の位置をずらす
function replaceRange(f, b, start, end, text) {
  b.text = b.text.slice(0, start) + text + b.text.slice(end);
  const delta = text.length - (end - start);
  f.marks = f.marks.filter((m) => m.bid !== b.id || m.end <= start || m.start >= end || (m.start === m.end && m.start === start));
  for (const m of f.marks) {
    if (m.bid !== b.id) continue;
    if (m.start >= end && !(m.start === start && m.end === start)) { m.start += delta; m.end += delta; }
  }
}
async function rejectMark(id) {
  const hit = findMark(id);
  if (!hit) return;
  const { f, m } = hit;
  const b = f.blocks.find((x) => x.id === m.bid);
  commit();
  f.marks = f.marks.filter((x) => x !== m);
  if (b) replaceRange(f, b, m.start, m.end, m.before);
  closeMarkPop();
  await refreshFlow(f);
}
async function acceptMark(id) {
  const hit = findMark(id);
  if (!hit) return;
  commit();
  hit.f.marks = hit.f.marks.filter((x) => x !== hit.m);
  closeMarkPop();
  await refreshFlow(hit.f);
}

const aiPanel = $('aiPanel');
function openAiPanel() {
  if (!S.pages.length) return say('先にPDFを開いてください');
  aiPanel.hidden = false;
  document.body.classList.add('ai-open');
  setTool('block');
  renderAiPanel();
}
function closeAiPanel() {
  aiPanel.hidden = true;
  document.body.classList.remove('ai-open');
}
const snapTexts = (f) => Object.fromEntries(f.blocks.filter((b) => b.type === 'text').map((b) => [b.id, b.text]));
function renderAiPanel() {
  if (!aiPanel || aiPanel.hidden) return;
  const f = flowOf(curItem());
  const vl = $('aiVersions');
  const cl = $('aiChanges');
  vl.innerHTML = '';
  cl.innerHTML = '';
  $('aiEmpty').hidden = !!f?.versions?.length;
  if (!f) {
    $('aiEmpty').textContent = '添削すると、ここに版の履歴と変更点が並びます。このページは添削の前にブロック編集に変わります。';
    $('aiBulk').hidden = true;
    return;
  }
  $('aiEmpty').textContent = '添削すると、ここに版の履歴と変更点が並びます。';
  (f.versions || []).forEach((v, n) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ai-ver';
    if (n === f.curVer) btn.classList.add('cur');
    const t = new Date(v.time);
    btn.innerHTML = '<span class="mp-dot"></span><span class="v-name"></span><span class="v-time"></span>';
    btn.querySelector('.mp-dot').style.background = n ? v.color : '#9ca3af';
    btn.querySelector('.v-name').textContent = n ? `第${n}版・${v.label}` : '原文';
    btn.querySelector('.v-time').textContent = `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`;
    btn.title = n === f.curVer ? '今表示している版' : 'この版に切り替える';
    btn.addEventListener('click', () => restoreVersion(f.id, n));
    li.append(btn);
    if (v.summary) {
      const p = document.createElement('p');
      p.className = 'v-summary';
      p.textContent = v.summary;
      li.append(p);
    }
    vl.append(li);
  });
  const marks = f.marks || [];
  $('aiBulk').hidden = !marks.length;
  $('aiChangeCount').textContent = marks.length ? `（${marks.length}件）` : '';
  for (const m of marks) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'ai-change';
    card.style.setProperty('--c', markColor(f, m));
    const d = document.createElement('div');
    d.className = 'mp-diff';
    const del = document.createElement('del');
    del.textContent = m.before || '（なし）';
    const ins = document.createElement('ins');
    ins.textContent = m.after || '（削除）';
    d.append(del, document.createTextNode(' → '), ins);
    const r = document.createElement('p');
    r.textContent = m.reason || '';
    card.append(d, r);
    card.addEventListener('click', () => showMark(f, m));
    cl.append(card);
  }
}
async function showMark(f, m) {
  const part = flowLayout(f).findIndex((p) => p.some((fr) => fr.b.id === m.bid));
  const pi = S.pages.findIndex((p) => p.flowOf === f.id && p.part === part);
  if (pi >= 0 && pi !== S.cur) { S.cur = pi; await render(); }
  const el = flowLayer.querySelector(`.fmark[data-mark="${m.id}"]`);
  if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); window.setTimeout(() => openMarkPop(m.id, el), 250); }
}
async function restoreVersion(id, n) {
  const f = S.flows[id];
  const v = f?.versions?.[n];
  if (!v || n === f.curVer) return;
  if (flowEd) await closeFlowEditor(true);
  commit();
  for (const b of f.blocks) if (b.type === 'text' && b.id in v.texts) b.text = v.texts[b.id];
  if (v.order) {
    const pos = new Map(v.order.map((x, i) => [x, i]));
    const inV = f.blocks.filter((b) => pos.has(b.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id));
    let k = 0;
    f.blocks = f.blocks.map((b) => (pos.has(b.id) ? inV[k++] : b));
  }
  f.marks = structuredClone(v.marks || []);
  f.curVer = n;
  closeMarkPop();
  await refreshFlow(f);
  say(n ? `第${n}版に切り替えました` : '原文に戻しました（版の履歴は残っています）');
}

// 添削する範囲（ブロック編集になっていなければ、先に変える）
async function prepareAi() {
  if (!S.pages.length) return null;
  if (flowEd) await closeFlowEditor(true);
  if (!flowOf(curItem())) await convertToFlow([S.cur]);
  const f = flowOf(curItem());
  if (!f) return null;
  const scope = $('aiScope').value;
  const onPage = new Set((flowLayout(f)[curItem().part] || []).map((fr) => fr.b.id));
  const targets = f.blocks.filter((b) => b.type === 'text' && b.text.trim() && (scope === 'all' || onPage.has(b.id)));
  if (!targets.length) { say('添削できる文字のブロックがありません'); return null; }
  const mode = document.querySelector('input[name="aiMode"]:checked')?.value || 'proofread';
  return { f, targets, mode, note: $('aiNote').value.trim() };
}

// APIキーなしで使う：頼む文をコピーして claude.ai に貼り、返事を貼り戻す
let manualJob = null;
async function copyAiPrompt() {
  const job = await prepareAi();
  if (!job) return;
  const text = chatPrompt(job.mode, job.note, job.targets.map((b) => ({ id: b.id, text: b.text })));
  manualJob = { flowId: job.f.id, mode: job.mode, ids: job.targets.map((b) => b.id) };
  try {
    await navigator.clipboard.writeText(text);
    $('aiStatus').textContent = 'コピーしました。claude.ai のチャットに貼って送り、返ってきた答えを下に貼り付けてください';
  } catch {
    // クリップボードが使えないときは、選んだ状態で見せる
    $('aiPaste').value = text;
    $('aiPaste').select();
    $('aiStatus').textContent = '自動でコピーできなかったので、下の文を ⌘C / Ctrl+C でコピーして claude.ai に貼ってください（このあと返事に入れ替えます）';
  }
  $('aiStatus').className = 'ai-status';
  $('aiManual').open = true;
}
function parseAiReply(text) {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  let body = fence ? fence[1] : text;
  const a = body.indexOf('{'), z = body.lastIndexOf('}');
  if (a < 0 || z < a) throw new Error('返事の中に結果（{ から始まる部分）が見つかりません');
  body = body.slice(a, z + 1);
  try {
    return JSON.parse(body);
  } catch {
    throw new Error('返事の形が崩れているようです。Claude に「JSONだけで返して」と頼み直してください');
  }
}
async function applyAiPaste() {
  const raw = $('aiPaste').value.trim();
  if (!raw) return say('Claude の返事を貼り付けてください');
  try {
    const data = parseAiReply(raw);
    const f = (manualJob && S.flows[manualJob.flowId]) || flowOf(curItem());
    if (!f) throw new Error('先に「コピー」を押してから、返事を貼り付けてください');
    const ids = new Set(manualJob?.ids || f.blocks.map((b) => b.id));
    const targets = f.blocks.filter((b) => ids.has(b.id));
    const mode = manualJob?.mode || document.querySelector('input[name="aiMode"]:checked')?.value || 'proofread';
    if (mode !== 'structure') data.order = [];
    // 違う文書の返事を貼ったときに、関係ない所を直さないようにする
    data.edits = (data.edits || []).filter((e) => ids.has(e.id));
    applyAiResult(f, mode, data, targets);
    $('aiPaste').value = '';
    $('aiStatus').textContent = '';
    manualJob = null;
  } catch (err) {
    $('aiStatus').textContent = err.message;
    $('aiStatus').className = 'ai-status error';
  }
}

async function runAi() {
  const job = await prepareAi();
  if (!job) return;
  const { f, targets, mode } = job;
  const btn = $('aiRunBtn');
  btn.disabled = true;
  $('aiStatus').textContent = 'Claude が読んでいます…（長い文章だと1分ほどかかります）';
  $('aiStatus').className = 'ai-status busy';
  try {
    const headers = { 'Content-Type': 'application/json' };
    const pass = localStorage.getItem('mekuru.aiPass');
    if (pass) headers['X-Mekuru-Pass'] = pass;
    const res = await fetch('./api/proofread', {
      method: 'POST',
      headers,
      body: JSON.stringify({ mode, note: $('aiNote').value.trim(), blocks: targets.map((b) => ({ id: b.id, text: b.text })) }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      const p = window.prompt('添削の合言葉を入れてください（公開先で設定したもの）');
      if (p) { localStorage.setItem('mekuru.aiPass', p); $('aiStatus').textContent = 'もう一度「添削する」を押してください'; }
      else $('aiStatus').textContent = '合言葉が必要です';
      return;
    }
    if (res.status === 501) {
      $('aiStatus').textContent = 'この公開先には APIキーが入っていません。下の「APIキーなしで使う」なら、いまの Claude のプランで添削できます';
      $('aiStatus').className = 'ai-status';
      $('aiManual').open = true;
      return;
    }
    if (!res.ok) throw new Error(data.message || `エラー（${res.status}）`);
    applyAiResult(f, mode, data, targets);
    $('aiStatus').textContent = data.summary ? '' : '添削しました';
    $('aiStatus').className = 'ai-status';
  } catch (err) {
    console.error(err);
    $('aiStatus').textContent = err.message === 'Failed to fetch' ? 'つながりませんでした。ネットにつながっているか確かめてください' : err.message;
    $('aiStatus').className = 'ai-status error';
  } finally {
    btn.disabled = false;
  }
}

function applyAiResult(f, mode, data, targets) {
  commit();
  if (!f.versions?.length) {
    f.versions = [{ label: '原文', time: Date.now(), texts: snapTexts(f), order: f.blocks.map((b) => b.id), marks: [] }];
    f.curVer = 0;
  }
  // 前の版の印は残す（版ごとに色を変えて見分けられるようにする）
  f.marks = f.marks || [];
  const ver = f.versions.length;
  let n = 0;
  for (const e of data.edits || []) {
    const b = f.blocks.find((x) => x.id === e.id && x.type === 'text');
    if (!b) continue;
    let cursor = 0;
    for (const ch of e.changes || []) {
      const before = String(ch.before ?? ''), after = String(ch.after ?? '');
      if (!before || before === after) continue;
      let at = b.text.indexOf(before, cursor);
      if (at < 0) at = b.text.indexOf(before);
      if (at < 0) continue;
      replaceRange(f, b, at, at + before.length, after);
      f.marks.push({ id: `m${uid++}`, bid: b.id, start: at, end: at + after.length, before, after, reason: String(ch.reason || ''), ver });
      cursor = at + after.length;
      n++;
    }
  }
  let moved = false;
  if (Array.isArray(data.order) && data.order.length) {
    // 並べ替えは、添削した範囲のブロックの中だけで行う
    const ids = new Set(targets.map((b) => b.id));
    const order = data.order.filter((x) => ids.has(x));
    const rest = targets.map((b) => b.id).filter((x) => !order.includes(x));
    const pos = new Map([...order, ...rest].map((x, i) => [x, i]));
    const sorted = f.blocks.filter((b) => pos.has(b.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id));
    let k = 0;
    const next = f.blocks.map((b) => (pos.has(b.id) ? sorted[k++] : b));
    moved = next.some((b, i) => b !== f.blocks[i]);
    f.blocks = next;
  }
  f.versions.push({
    label: AI_MODES[mode] || '添削', time: Date.now(), color: VCOLORS[(ver - 1) % VCOLORS.length],
    summary: [data.summary, moved ? '段落の順番を入れ替えました。' : ''].filter(Boolean).join(' '),
    texts: snapTexts(f), order: f.blocks.map((b) => b.id), marks: structuredClone(f.marks),
  });
  f.curVer = ver;
  refreshFlow(f);
  say(n || moved ? `第${ver}版：${n}か所を直しました${moved ? '（段落の順番も変更）' : ''}。色のついた所を押すと、変更前と理由が見られます` : '直すところは見つかりませんでした');
}

// 書き出し：段落は高解像度の画像にして、画像ブロックはそのまま置く
async function drawFlowPdf(out, page, item, embedImage) {
  const f = flowOf(item);
  for (const fr of flowLayout(f)[item.part] || []) {
    const b = fr.b;
    if (b.type === 'img') {
      const img = await embedImage(S.assets[b.src]);
      page.drawImage(img, { x: b.x, y: f.H - fr.y - b.h, width: b.w, height: b.h });
      continue;
    }
    const k = 4, extra = 24;
    const c = document.createElement('canvas');
    c.width = Math.ceil((b.w + extra) * k);
    c.height = Math.ceil(fr.h * k);
    const ctx = c.getContext('2d');
    ctx.scale(k, k);
    ctx.translate(-b.x, -fr.y);
    drawTextFrag(ctx, fr, 1);
    const png = await new Promise((ok) => c.toBlob(ok, 'image/png'));
    const img = await out.embedPng(new Uint8Array(await png.arrayBuffer()));
    page.drawImage(img, { x: b.x, y: f.H - fr.y - fr.h, width: c.width / k, height: c.height / k });
  }
}

/* ---------- ツールと設定 ---------- */
function setTool(name) {
  closeEditor(true);
  if (name !== 'block') {
    if (flowEd) closeFlowEditor(true);
    S.selBlock = null;
    closeMarkPop();
  }
  S.tool = name;
  if (S.colors[name]) S.color = S.colors[name];
  document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === name)));
  if (name !== 'select') S.selAnn = null;
  drawOverlay();
  drawFlowLayer();
}

// 選択中の書き込みがあればそれに、なければ次に描くものに効かせる
function applyProp(prop, value) {
  if (S.tool === 'block' && selectedBlock()) return applyBlockProp(prop, value);
  S[prop] = value;
  if (prop === 'color' && S.colors[S.tool]) S.colors[S.tool] = value;
  const a = S.selAnn && findAnn(S.selAnn);
  const target = prop === 'color' ? 'color' : prop === 'width' ? 'width' : 'size';
  const noColor = a && (a.type === 'white' || a.type === 'image');
  if (a && !(noColor && prop === 'color') && !(prop === 'size' && a.type !== 'text')) {
    commit();
    a[target] = value;
    scheduleSave();
  }
  drawOverlay();
}

function syncProps() {
  if (S.tool === 'block') return syncBlockProps();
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
async function textImage(out, text, sizePt, color, halo, family = TEXT_FONT) {
  const key = JSON.stringify([text, sizePt, color, halo, family]);
  if (textCache.has(key)) return textCache.get(key);
  const k = 4; // 4倍の解像度で描く
  const px = sizePt * k;
  const font = `${px}px ${family}`;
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
  const { rgb, degrees, LineCapStyle, BlendMode } = PDFLib;
  const images = new Map();
  const embedImage = async (src) => {
    if (!images.has(src)) {
      const bytes = await (await fetch(src)).arrayBuffer();
      if (!src.startsWith('data:image/png') && !/^data:image\/jpe?g/.test(src)) throw new Error('対応していない画像です');
      images.set(src, src.startsWith('data:image/png') ? await out.embedPng(bytes) : await out.embedJpg(bytes));
    }
    return images.get(src);
  };
  for (const i of indices) {
    const item = S.pages[i];
    let page, R;
    if (item.blank) {
      page = out.addPage([item.blank.w, item.blank.h]);
      R = item.rot % 360;
      page.setRotation(degrees(R));
    } else {
      const src = byDoc(item.docId).lib;
      const [copied] = await out.copyPages(src, [item.num - 1]);
      const orig = copied.getRotation().angle;
      R = (((orig + item.rot) % 360) + 360) % 360;
      copied.setRotation(degrees(R));
      out.addPage(copied);
      page = out.getPage(out.getPageCount() - 1);
    }
    const box = page.getCropBox();
    const map = pageMapper(box, R);
    // 画面上の幅・高さ（回転後, pt）
    const [DW, DH] = R % 180 ? [box.height, box.width] : [box.width, box.height];
    if (item.flowOf && flowOf(item)) await drawFlowPdf(out, page, item, embedImage);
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
        if (a.type === 'hi') page.drawRectangle({ ...r, color: c, opacity: 0.45, blendMode: BlendMode.Multiply });
        else if (a.type === 'image') placeImage(await embedImage(a.src), a.x, a.y, a.w * DW, a.h * DH);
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
        placeImage(t.img, a.x + (14 - t.pad) / DW, a.y - (0.5 * LINE_H * 12) / DH, t.w, t.h);
      } else if (a.type === 'text') {
        const t = await textImage(out, a.text, a.size || 16, hex, false, fontOf(a));
        placeImage(t.img, a.x, a.y, t.w, t.h);
      }
    }
  }
  return out.save();
}

async function exportPdf() {
  if (!S.pages.length) return say('先にPDFを開いてください');
  closeEditor(true);
  if (flowEd) await closeFlowEditor(true);
  try {
    setSaved('書き出し中…');
    const bytes = await buildPdf(S.pages.map((_, i) => i));
    download(new Blob([bytes], { type: 'application/pdf' }), `${baseName()}-edited.pdf`);
    setSaved('書き出しました');
    return true;
  } catch (err) {
    console.error(err);
    say(`書き出しに失敗しました: ${err.message}`);
    setSaved('');
    return false;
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
  say(n ? `${n}ページ分の書き込みを読み込みました` : '一致するページがありません');
  await renderAll();
  scheduleSave();
}

/* ---------- 画像・署名・はんこ ---------- */
const loadImg = (src) => new Promise((ok, ng) => {
  const img = new Image();
  img.onload = () => ok(img);
  img.onerror = () => ng(new Error('画像を読み込めませんでした'));
  img.src = src;
});

// 書き出せる形（PNG・JPEG）にそろえ、大きすぎる画像は縮める
async function normalizeImage(file) {
  const src = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(file); });
  const img = await loadImg(src);
  const max = 2000;
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const isJpeg = /^data:image\/jpe?g/.test(src);
  if (k === 1 && (isJpeg || /^data:image\/png/.test(src))) return { src, w: img.naturalWidth, h: img.naturalHeight };
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k);
  c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { src: isJpeg ? c.toDataURL('image/jpeg', 0.9) : c.toDataURL('image/png'), w: c.width, h: c.height };
}

// 画像を今のページの見えている真ん中あたりに置く。widthPt は書き出し時の幅（pt）
function insertImage(src, pxW, pxH, widthPt) {
  if (!S.pages.length) return say('先にPDFを開いてください');
  closeEditor(true);
  if (S.tool === 'block' && flowOf(curItem())) return insertImageBlock(src, pxW, pxH, widthPt);
  const pageWpt = view.W / S.zoom, pageHpt = view.H / S.zoom;
  let wPt = Math.min(widthPt, pageWpt * 0.8);
  let hPt = (wPt * pxH) / pxW;
  if (hPt > pageHpt * 0.8) { hPt = pageHpt * 0.8; wPt = (hPt * pxW) / pxH; }
  const area = document.querySelector('.canvas-area');
  const r = overlay.getBoundingClientRect();
  const ar = area.getBoundingClientRect();
  const cu = Math.max(0.1, Math.min(0.9, ((ar.left + ar.width / 2) - r.left) / r.width));
  const cv = Math.max(0.1, Math.min(0.9, ((ar.top + ar.height / 2) - r.top) / r.height));
  const w = wPt / pageWpt, h = hPt / pageHpt;
  commit();
  // 続けて入れたときに同じ場所に重ならないよう、少しずつずらす
  const n = curItem().anns.filter((x) => x.type === 'image').length % 5;
  const clamp = (c, size) => Math.max(0, Math.min(1 - size, c - size / 2));
  const a = { id: `a${uid++}`, type: 'image', src, x: clamp(cu + (n * 16) / view.W, w), y: clamp(cv + (n * 16) / view.H, h), w, h };
  curItem().anns.push(a);
  setTool('select');
  S.selAnn = a.id;
  drawOverlay();
  refreshThumbBadge();
  scheduleSave();
}

async function insertImageFile(file) {
  try {
    const { src, w, h } = await normalizeImage(file);
    insertImage(src, w, h, 240);
  } catch (err) {
    say(err.message);
  }
}

// はんこ：赤い枠と文字を画像にして置く
function makeStamp(text, withDate) {
  const k = 4;
  const font = (px, bold) => `${bold ? 700 : 500} ${px * k}px ${TEXT_FONT}`;
  const c = document.createElement('canvas');
  let ctx = c.getContext('2d');
  ctx.font = font(22, true);
  const d = new Date();
  const date = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  const tw = Math.max(ctx.measureText(text).width / k, withDate ? 84 : 0);
  const W = Math.ceil(tw + 28), H = withDate ? 64 : 42;
  c.width = W * k;
  c.height = H * k;
  ctx = c.getContext('2d');
  ctx.scale(k, k);
  const red = '#d4383e';
  ctx.strokeStyle = red;
  ctx.fillStyle = red;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(2, 2, W - 4, H - 4, 7);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 22px ${TEXT_FONT}`;
  ctx.fillText(text, W / 2, withDate ? 22 : H / 2 + 1);
  if (withDate) {
    ctx.beginPath();
    ctx.moveTo(8, 38);
    ctx.lineTo(W - 8, 38);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.font = `500 13px ${TEXT_FONT}`;
    ctx.fillText(date, W / 2, 50);
  }
  insertImage(c.toDataURL('image/png'), c.width, c.height, W * 0.9);
}

// 署名：ダイアログの中でペンで書いて、余白を切って画像にする
const SIGN_KEY = 'mekuru.signatures';
const signDialog = $('signDialog');
const signPad = $('signPad');
let signStroke = null, signDirty = false;
function savedSigns() {
  try { return JSON.parse(localStorage.getItem(SIGN_KEY)) || []; } catch { return []; }
}
function renderSavedSigns() {
  const box = $('savedSigns');
  box.innerHTML = '';
  const list = savedSigns();
  $('savedSignsWrap').hidden = !list.length;
  list.forEach((sig, i) => {
    const item = document.createElement('div');
    item.className = 'saved-sign';
    const use = document.createElement('button');
    use.type = 'button';
    use.title = 'この署名を使う';
    use.innerHTML = `<img alt="保存した署名${i + 1}" src="${sig.src}">`;
    use.addEventListener('click', () => { signDialog.close(); insertImage(sig.src, sig.w, sig.h, 160); });
    const del = iconBtn('close', 'この署名を消す', () => {
      const next = savedSigns();
      next.splice(i, 1);
      localStorage.setItem(SIGN_KEY, JSON.stringify(next));
      renderSavedSigns();
    });
    item.append(use, del);
    box.append(item);
  });
}
function clearSignPad() {
  const ctx = signPad.getContext('2d');
  ctx.clearRect(0, 0, signPad.width, signPad.height);
  signDirty = false;
  signPad.classList.remove('dirty');
  $('signUseBtn').disabled = true;
}
function openSignDialog() {
  if (!S.pages.length) return say('先にPDFを開いてください');
  const dpr = window.devicePixelRatio || 1;
  const r = signPad.getBoundingClientRect();
  signDialog.showModal();
  const rr = signPad.getBoundingClientRect();
  signPad.width = Math.round((rr.width || r.width || 480) * dpr);
  signPad.height = Math.round((rr.height || r.height || 180) * dpr);
  clearSignPad();
  renderSavedSigns();
}
function padPoint(e) {
  const r = signPad.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * signPad.width, ((e.clientY - r.top) / r.height) * signPad.height];
}
signPad.addEventListener('pointerdown', (e) => {
  signPad.setPointerCapture(e.pointerId);
  signStroke = padPoint(e);
});
signPad.addEventListener('pointermove', (e) => {
  if (!signStroke) return;
  const p = padPoint(e);
  const ctx = signPad.getContext('2d');
  ctx.strokeStyle = $('signColor').value;
  ctx.lineWidth = 3 * (window.devicePixelRatio || 1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(...signStroke);
  ctx.lineTo(...p);
  ctx.stroke();
  signStroke = p;
  signDirty = true;
  signPad.classList.add('dirty');
  $('signUseBtn').disabled = false;
});
signPad.addEventListener('pointerup', () => { signStroke = null; });
function trimmedSign() {
  const { width: w, height: h } = signPad;
  const data = signPad.getContext('2d').getImageData(0, 0, w, h).data;
  let x1 = w, y1 = h, x2 = 0, y2 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] > 8) { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); }
  }
  if (x2 <= x1 || y2 <= y1) return null;
  const pad = 6;
  x1 = Math.max(0, x1 - pad); y1 = Math.max(0, y1 - pad);
  x2 = Math.min(w, x2 + pad); y2 = Math.min(h, y2 + pad);
  const c = document.createElement('canvas');
  c.width = x2 - x1;
  c.height = y2 - y1;
  c.getContext('2d').drawImage(signPad, x1, y1, c.width, c.height, 0, 0, c.width, c.height);
  return { src: c.toDataURL('image/png'), w: c.width, h: c.height };
}
$('signClearBtn').addEventListener('click', clearSignPad);
$('signCancelBtn').addEventListener('click', () => signDialog.close());
$('signUseBtn').addEventListener('click', () => {
  if (!signDirty) return;
  const sig = trimmedSign();
  if (!sig) return;
  if ($('signSave').checked) {
    const list = [sig, ...savedSigns()].slice(0, 5);
    try { localStorage.setItem(SIGN_KEY, JSON.stringify(list)); } catch { /* 容量オーバーは保存しないだけ */ }
  }
  signDialog.close();
  insertImage(sig.src, sig.w, sig.h, 160);
});

/* ---------- コピー・貼り付け ---------- */
let clip = null;
// 位置は割合で持っているので、形の違うページに貼るときは pt に直してから合わせる
function copyAnn() {
  const a = S.selAnn && findAnn(S.selAnn);
  if (!a) return false;
  clip = { a: structuredClone(a), W: view.W / S.zoom, H: view.H / S.zoom, n: 0 };
  return true;
}
function pasteAnn() {
  if (!clip || !S.pages.length) return;
  commit();
  const a = structuredClone(clip.a);
  a.id = `a${uid++}`;
  const W = view.W / S.zoom, H = view.H / S.zoom;
  if (a.type === 'image') {
    a.w = (a.w * clip.W) / W;
    a.h = (a.h * clip.H) / H;
    const k = Math.min(1, 1 / a.w, 1 / a.h);
    a.w *= k; a.h *= k;
  }
  clip.n = (clip.n % 6) + 1;
  moveAnn(a, (12 * clip.n) / W, (12 * clip.n) / H);
  if (BOX_TYPES.has(a.type)) {
    a.x = Math.max(0, Math.min(1 - a.w, a.x));
    a.y = Math.max(0, Math.min(1 - a.h, a.y));
  }
  curItem().anns.push(a);
  setTool('select');
  S.selAnn = a.id;
  drawOverlay();
  refreshThumbBadge();
  scheduleSave();
}

/* ---------- 使い方のヒント ---------- */
const HINT_KEY = 'mekuru.hintClosed';
function showHint() {
  if (localStorage.getItem(HINT_KEY)) return;
  $('hint').hidden = false;
}
$('hintClose').addEventListener('click', () => {
  $('hint').hidden = true;
  localStorage.setItem(HINT_KEY, '1');
});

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
on('closeBtn', 'click', goHome);
on('homeBtn', 'click', (e) => { e.preventDefault(); goHome(); });
on('convertFlowBtn', 'click', needDoc(() => { setTool('block'); convertToFlow([S.cur]); }));
on('revertFlowBtn', 'click', needDoc(() => revertFlow(curItem().flowOf)));
on('aiBtn', 'click', () => (aiPanel.hidden ? openAiPanel() : closeAiPanel()));
on('aiClose', 'click', closeAiPanel);
on('aiRunBtn', 'click', runAi);
on('aiCopyBtn', 'click', copyAiPrompt);
on('aiApplyBtn', 'click', applyAiPaste);
on('aiAcceptAll', 'click', async () => {
  const f = flowOf(curItem());
  if (!f?.marks?.length) return;
  commit();
  f.marks = [];
  closeMarkPop();
  await refreshFlow(f);
});
document.addEventListener('pointerdown', (e) => {
  if (!markPop.hidden && !markPop.contains(e.target) && !e.target.closest('.fmark, .ai-change')) closeMarkPop();
});

// 最初の画面に戻る。書き込みなどがあれば、保存するか先に聞く
const hasWork = () => hist.undo.length > 0 || Object.keys(S.flows).length > 0 || S.pages.some((p) => p.anns.length);
async function goHome() {
  if (!S.pages.length) return;
  closeEditor(true);
  if (flowEd) await closeFlowEditor(true);
  if (!hasWork()) { await leaveToTop(); return; }
  $('leaveDialog').showModal();
}
async function leaveToTop() {
  $('leaveDialog').close();
  closeAiPanel();
  await closeDoc();
  setTool('select');
  window.scrollTo(0, 0);
}
on('leaveCancel', 'click', () => $('leaveDialog').close());
on('leaveDiscard', 'click', leaveToTop);
on('leaveSave', 'click', async () => {
  $('leaveSave').disabled = true;
  const ok = await exportPdf();
  $('leaveSave').disabled = false;
  if (ok) leaveToTop();
  else $('leaveDialog').close();
});
on('blankPageBtn', 'click', needDoc(addBlankPage));
on('dupPageBtn', 'click', needDoc(() => duplicatePage(S.cur)));
on('imageBtn', 'click', needDoc(() => $('imgInput').click()));
on('imgInput', 'change', (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) insertImageFile(f);
});
on('signBtn', 'click', openSignDialog);
$('stampMenu').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.stopPropagation(); $('stampMenu').removeAttribute('open'); $('stampMenu').querySelector('summary').focus(); }
});
// ツールバーは横にスクロールするので、はんこのメニューは画面に固定して出す
$('stampMenu').addEventListener('toggle', () => {
  if (!$('stampMenu').open) return;
  const r = $('stampMenu').querySelector('summary').getBoundingClientRect();
  const list = $('stampMenu').querySelector('.stamp-list');
  list.style.top = `${r.bottom + 6}px`;
  list.style.left = `${Math.min(r.left, window.innerWidth - 260)}px`;
});
document.querySelectorAll('[data-stamp]').forEach((b) => b.addEventListener('click', () => {
  if (!S.pages.length) return say('先にPDFを開いてください');
  makeStamp(b.dataset.stamp, b.hasAttribute('data-date'));
}));
on('stampCustomForm', 'submit', (e) => {
  e.preventDefault();
  const t = $('stampCustom').value.trim();
  if (!t || !S.pages.length) return;
  makeStamp(t, $('stampCustomDate').checked);
  $('stampMenu').removeAttribute('open');
});
on('selExtractBtn', 'click', extractPdf);
on('selClearBtn', 'click', () => {
  S.selected.clear();
  document.querySelectorAll('#thumbList input[type=checkbox]').forEach((c) => (c.checked = false));
  updateExtractBtn();
  scheduleSave();
});
on('helpBtn', 'click', () => openGuide());
on('emptyGuideBtn', 'click', () => openGuide(0));

/* ---------- 使い方ガイド（ステップごとに見る） ---------- */
const guideSteps = [...document.querySelectorAll('.guide-step')];
let guideAt = 0;
guideSteps.forEach((st, i) => {
  const tab = document.createElement('button');
  tab.type = 'button';
  tab.textContent = st.dataset.title;
  tab.addEventListener('click', () => showGuide(i));
  $('guideTabs').append(tab);
  const dot = document.createElement('button');
  dot.type = 'button';
  dot.setAttribute('aria-label', `${i + 1}. ${st.dataset.title}`);
  dot.addEventListener('click', () => showGuide(i));
  $('guideDots').append(dot);
});
function showGuide(i) {
  guideAt = Math.max(0, Math.min(guideSteps.length - 1, i));
  guideSteps.forEach((st, k) => { st.hidden = k !== guideAt; });
  [...$('guideTabs').children].forEach((b, k) => b.setAttribute('aria-current', String(k === guideAt)));
  [...$('guideDots').children].forEach((b, k) => b.setAttribute('aria-current', String(k === guideAt)));
  $('guideCount').textContent = `${guideAt + 1} / ${guideSteps.length}`;
  $('guidePrev').disabled = guideAt === 0;
  const last = guideAt === guideSteps.length - 1;
  $('guideNext').querySelector('span').textContent = last ? 'はじめる' : '次へ';
  $('guideTabs').children[guideAt]?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
function openGuide(i = guideAt) {
  showGuide(i);
  $('guideDialog').showModal();
  localStorage.setItem('mekuru.guideSeen', '1');
}
on('guidePrev', 'click', () => showGuide(guideAt - 1));
on('guideNext', 'click', () => (guideAt === guideSteps.length - 1 ? $('guideDialog').close() : showGuide(guideAt + 1)));
on('guideClose', 'click', () => $('guideDialog').close());
on('guideShortcuts', 'click', () => { $('guideDialog').close(); $('helpDialog').showModal(); });
$('guideDialog').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') { e.preventDefault(); showGuide(guideAt + 1); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); showGuide(guideAt - 1); }
});
// 外側（暗い部分）を押したら閉じる
$('guideDialog').addEventListener('click', (e) => { if (e.target === $('guideDialog')) $('guideDialog').close(); });

on('helpClose', 'click', () => $('helpDialog').close());
on('openInput', 'change', (e) => withFile(e.target, openFresh));
on('mergeInput', 'change', (e) => withFile(e.target, mergeFile));
on('annInput', 'change', async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) await loadAnns(f).catch((err) => say(`読み込みに失敗: ${err.message}`));
});
// メニューは項目を選んだら閉じる
document.querySelectorAll('.menu').forEach((m) => {
  m.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b && b.type !== 'submit' && !b.closest('form')) m.removeAttribute('open');
  });
});
document.addEventListener('click', (e) => {
  document.querySelectorAll('.menu[open]').forEach((m) => { if (!m.contains(e.target)) m.removeAttribute('open'); });
});

on('undoBtn', 'click', undo);
on('redoBtn', 'click', redo);
on('prevBtn', 'click', () => goPage(S.cur - 1));
on('nextBtn', 'click', () => goPage(S.cur + 1));
on('pageInput', 'change', (e) => { goPage(Number(e.target.value) - 1); e.target.blur(); });
on('pageInput', 'keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
on('zoomInBtn', 'click', () => setZoom(S.zoom * 1.2));
on('zoomOutBtn', 'click', () => setZoom(S.zoom / 1.2));
on('fitBtn', 'click', () => fitWidth());
on('fitPageBtn', 'click', () => fitPage());
on('rotateBtn', 'click', needDoc(() => rotatePage(S.cur)));
on('searchInput', 'keydown', (e) => { if (e.key === 'Enter') doSearch(); });
on('searchInput', 'search', () => { if (!$('searchInput').value) doSearch(); });
document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
document.querySelectorAll('.swatch').forEach((b) => b.addEventListener('click', () => applyProp('color', b.dataset.color)));
on('colorPick', 'change', (e) => applyProp('color', e.target.value));
document.querySelectorAll('[data-width]').forEach((b) => b.addEventListener('click', () => applyProp('width', Number(b.dataset.width))));
on('sizeSelect', 'change', (e) => applyProp('size', Number(e.target.value)));
on('deleteAnnBtn', 'click', () => (S.tool === 'block' && S.selBlock ? deleteBlock(S.selBlock) : deleteSelectedAnn()));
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
  const cap = document.createElement('span');
  cap.className = 'cap';
  cap.textContent = t.short || t.label;
  b.append(cap);
});
// ブラウザ標準のツールチップは出るのが遅いので、すぐ出る吹き出しに置き換える
document.querySelectorAll('.toolbar [title], .viewbar [title], .topbar [title]').forEach((b) => {
  b.dataset.tip = b.title;
  b.removeAttribute('title');
});

window.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  if (document.querySelector('dialog[open]')) return;
  // 書き出し・開くは、入力欄にいても効かせる
  if (mod && k === 's') { e.preventDefault(); document.activeElement?.blur?.(); exportPdf(); return; }
  if (mod && k === 'o') { e.preventDefault(); $('openInput').click(); return; }
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.isComposing) return;
  if (k === 'escape' && !markPop.hidden) { closeMarkPop(); return; }
  if (S.tool === 'block' && S.selBlock && selectedBlock()) {
    const b = selectedBlock();
    if (k === 'enter' && b.type === 'text') { e.preventDefault(); openFlowEditor(b.id); return; }
    if (k === 'delete' || k === 'backspace') { e.preventDefault(); deleteBlock(b.id); return; }
    if (e.altKey && (k === 'arrowup' || k === 'arrowdown')) { e.preventDefault(); moveBlockBy(b.id, k === 'arrowup' ? -1 : 1); return; }
    if (mod && k === 'd') { e.preventDefault(); duplicateBlock(b.id); return; }
    if (k === 'escape') { S.selBlock = null; drawFlowLayer(); return; }
  }
  if (mod && k === 'c') { if (copyAnn()) e.preventDefault(); return; }
  if (mod && k === 'x') { if (copyAnn()) { e.preventDefault(); deleteSelectedAnn(); } return; }
  if (mod && k === 'v') { if (clip) { e.preventDefault(); pasteAnn(); } return; }
  if (mod && k === 'd') { e.preventDefault(); if (copyAnn()) pasteAnn(); return; }
  if (!mod && (e.key === '?' || (e.shiftKey && k === '/'))) { openGuide(); return; }
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod && k === 'f') { e.preventDefault(); $('searchInput').focus(); return; }
  if (mod && (k === '=' || k === '+')) { e.preventDefault(); setZoom(S.zoom * 1.2); return; }
  if (mod && k === '-') { e.preventDefault(); setZoom(S.zoom / 1.2); return; }
  if (mod && k === '0') { e.preventDefault(); fitPage(); return; }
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
  .then((ok) => {
    // はじめて来た人には、最初に使い方ガイドを見せる
    if (!ok && !localStorage.getItem('mekuru.guideSeen')) openGuide(0);
    return ok ? renderAll() : render();
  })
  .catch((err) => { console.error(err); render(); });
// 動作確認用（?debug のときだけ）
if (location.search.includes('debug')) window.__mekuru = { S, flowLayout, wrapBlock };
