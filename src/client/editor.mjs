import * as PDFLib from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { chatPrompt } from '../prompt.mjs';
import { guideSeen, openGuide } from './ui';

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;

const $ = (id) => document.getElementById(id);
const canvas = $('pdfCanvas');
const overlay = $('annOverlay');
const notice = $('notice');
const status = $('status');

let uid = 1;
let editStart = null; // 編集モードに入ったときの中身（「終わる」で直したかどうかを見る）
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
  flows: {}, // 編集モードの文書 id -> { id, W, H, m, blocks, marks, versions, src }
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
      pageNo: !!S.pageNo,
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
  S.pageNo = !!sess.pageNo;
  fileHandle = (await store.get('handle').catch(() => null)) || null;
  syncSaveLabel();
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
  // 編集モードにする前まで戻したときは、すぐまた変換しないように編集モードを抜ける
  if (S.tool === 'block' && S.pages.some((p) => !p.flowOf)) setTool('select');
  if (S.tool === 'block') joinFlows();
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
  useHandle(nextHandle);
  nextHandle = null;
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
    leaveStack();
    status.textContent = '';
    $('pageTotal').textContent = '0';
    return;
  }
  const item = curItem();
  if (S.tool === 'block' && flowOf(item)) {
    if (!(await renderStack(item))) return;
    afterRender(item);
    return;
  }
  leaveStack();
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
  afterRender(item);
}
function afterRender(item) {
  drawOverlay();
  if (editing) placeEditor();
  drawFlowLayer();
  drawPageNos();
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
  // 縦につないで表示しているときは、そのページまでスクロールする
  const sf = stack && S.pages[i]?.flowOf === stack.fid ? S.flows[stack.fid] : null;
  if (sf && S.tool === 'block') {
    if (flowEd) closeFlowEditor(true);
    S.cur = i;
    $('pageInput').value = String(i + 1);
    $('prevBtn').disabled = S.cur === 0;
    $('nextBtn').disabled = S.cur === S.pages.length - 1;
    markCurrentThumb();
    scrollToPart(sf, S.pages[i].part, true);
    scheduleSave();
    return;
  }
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
  // 大きさを変えても、真ん中に見えていた所が、そのまま真ん中に残るようにする
  const area = document.querySelector('.canvas-area');
  const mid = () => {
    const a = area.getBoundingClientRect(), w = $('pageWrap').getBoundingClientRect();
    return { x: (a.left + a.width / 2 - w.left) / w.width, y: (a.top + a.height / 2 - w.top) / w.height, w: w.width, h: w.height };
  };
  const was = mid();
  S.zoom = Math.max(0.3, Math.min(4, Math.round(z * 100) / 100));
  await render();
  const now = mid();
  area.scrollBy((was.x - now.x) * now.w, (was.y - now.y) * now.h);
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
  if (!draw) return;
  await setZoom(S.zoom);
  if (mode === 'page' && stack) scrollToPart(flowOf(curItem()), curItem().part);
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
  staleList = false;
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
      // offsetY は中の画像やボタンからの位置になるので、枠の位置から測る
      const box = li.getBoundingClientRect();
      const after = e.clientY > box.top + box.height / 2;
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
  if (flowOf(p)) orderFlow(flowOf(p));
  await renderAll();
  if (stack && p.flowOf === stack.fid) scrollToPart(flowOf(p), p.part, true);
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
  if (S.pages[i].flowOf) return say('編集モードのページは回転できません');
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
  if (S.pages[i].flowOf) return say('編集モードのページは複製できません（ブロックの複製は ⌘D / Ctrl+D）');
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
  if (flowOf(item)) return addFlowPage(item);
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
  block: { key: 'b', label: '編集（段落・表・画像を直す・並べ替える）', short: '編集' },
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
  // 編集モード中は、重ねた画像などはブロックの画面に描く
  if (stack && S.tool === 'block' && !drawOverlay.q) {
    drawOverlay.q = true;
    queueMicrotask(() => { drawOverlay.q = false; drawFlowLayer(); });
  }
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
    // 空白だけの断片は捨てるが、直前の断片のあとに空白があったことは覚えておく（「1. 目的」の空白が消えないように）
    if (!it.str || !it.str.trim()) { if (it.str && runs.length) runs[runs.length - 1].sp = true; continue; }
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
    // 日本語のフォントは pdf.js が「monospace」と報告することがあるので、等幅とみなさない
    const cjk = /[\u3000-\u9fff\uff00-\uffef]/.test(it.str);
    const fixedFont = font === 'mono' && cjk ? (/mincho|明朝|serif/.test(fam) ? 'serif' : 'sans') : font;
    // pdf.js は日本語フォントの中黒「・」を「‧」（U+2027）として返すことがあるので戻す
    runs.push({ x1, y1, x2, y2, str: it.str.replace(/\u2027/g, '・'), size, font: fixedFont, fontName: it.fontName, base: f });
  }
  // 同じ高さに並んでいて間が近い断片は、1行にまとめる
  runs.sort((p, q) => (Math.abs(p.y1 - q.y1) > p.size * 0.3 ? p.y1 - q.y1 : p.x1 - q.x1));
  const lines = [];
  for (const r of runs) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y1 - r.y1) < r.size * 0.3 && r.x1 - last.x2 < r.size * 1.2 && r.x1 >= last.x1) {
      const gap = (r.x1 - last.x2 > r.size * 0.25 || last.sp) && !/\s$/.test(last.str) && r.x1 - last.x2 > -r.size * 0.1 ? ' ' : '';
      last.str += gap + r.str;
      last.sp = r.sp;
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
  if (item.flowOf) return say('編集モードのページは「編集」ツール（B）で、段落をそのまま直せます');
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

/* ---------- 編集モード（段落・画像ごとに直す・並べ替える） ---------- */
// ページを「ブロック」（段落の文字、または画像）の並びに置き換える。
// ブロックはページごとに上から順に並べ、入りきらない分だけを次のページに送る。
// 位置・大きさはすべて pt。編集モードのページは { flowOf: 文書id, part: 何枚目か } を持つ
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
    // 箇条書き・番号付きの行は、2行目以降を記号のぶん字下げする
    const m = para.match(LIST_RE);
    const ind = m && para.length > m[0].length ? Math.min(b.w * 0.4, width(m[0])) : 0;
    const first = out.length;
    const lim = () => (out.length > first ? b.w - ind : b.w);
    const push = (o) => out.push(out.length > first ? { ...o, ind } : o);
    for (const tok of para.match(TOKEN_RE) || []) {
      const fits = width(line + tok.trimEnd()) <= lim() + 0.01;
      if (!line || fits || NO_START.has(tok[0])) {
        if (!line && !fits && tok.length > 1 && tok.trim()) {
          // 1語で幅を超えるときは文字の途中で折る
          for (const ch of tok) {
            if (line && width(line + ch) > lim()) { push({ s: line, start }); start = pos; line = ''; }
            line += ch;
            pos += ch.length;
          }
          continue;
        }
        line += tok;
      } else if (!tok.trim()) {
        // 折り返しの位置の空白は次の行の頭に持ち越さない
        push({ s: line, start });
        line = '';
        start = pos + tok.length;
      } else {
        push({ s: line, start });
        line = tok;
        start = pos;
      }
      pos += tok.length;
    }
    push({ s: line, start });
    offset += para.length + 1;
  }
  wrapCache.set(key, out);
  return out;
}
const lineX = (b, s, ind = 0) => (b.align === 'center' ? b.x + (b.w - textW(b, s)) / 2 : b.align === 'right' ? b.x + b.w - textW(b, s) : b.x + ind);
// 箇条書き・番号付きの行の頭
const LIST_RE = /^([ 　]*)([・•●○■□◆◇▶►※＊*\-–—]|\d+[.)．、]|[(（]\d+[)）]|[①-⑳])([ 　]*)/;
const NUM_RE = /^([ 　]*)(\d+)([.)．、])([ 　]*)/;
// 続いている番号付きの行を、1つめの番号から順に振り直す
function renumber(text) {
  const ls = text.split('\n');
  let prev = null;
  for (let i = 0; i < ls.length; i++) {
    const m = ls[i].match(NUM_RE);
    if (m && prev && prev.ind === m[1] && prev.sep === m[3]) {
      prev.n++;
      ls[i] = `${m[1]}${prev.n}${m[3]}${m[4]}${ls[i].slice(m[0].length)}`;
    } else if (m) prev = { ind: m[1], sep: m[3], n: Number(m[2]) };
    else if (!ls[i].trim()) prev = null; // 空行で番号は区切る（番号を外した行はまたいで続ける）
  }
  return ls.join('\n');
}
// 箇条書き・番号付きにする（全部の行がそうなら、外す）
function toggleList(text, kind) {
  const ls = text.split('\n');
  const re = kind === 'num' ? NUM_RE : LIST_RE;
  const all = ls.filter((l) => l.trim()).every((l) => re.test(l));
  let n = 0;
  return renumber(ls.map((l) => {
    const body = l.replace(LIST_RE, '');
    if (all) return body;
    if (!l.trim()) return l;
    n++;
    return kind === 'num' ? `${n}. ${body}` : `・${body}`;
  }).join('\n'));
}

// 帯（元のPDFを横に切った1枚の絵と、その上の直せる文字）の高さと、文字が増えた分の伸ばし方
const BAND_K = 3;
function bandLayout(b) {
  const rows = [];
  for (const t of [...b.texts].sort((p, q) => p.y0 - q.y0)) {
    const top = t.y0, bot = t.y0 + textH0(t);
    const r = rows.find((x) => top < x.bot - 0.5 && bot > x.top + 0.5);
    if (r) { r.ts.push(t); r.top = Math.min(r.top, top); r.bot = Math.max(r.bot, bot); }
    else rows.push({ ts: [t], top, bot });
  }
  rows.sort((p, q) => p.top - q.top);
  const sh = {}, cuts = [], splits = [];
  let off = 0, prevBot = null;
  for (const r of rows) {
    let d = 0, cut = 0;
    // 行と行のあいだ（伸ばしたあとの位置）は、ページをまたぐときに切ってよい場所
    if (prevBot != null && r.top + off > prevBot + 0.5) splits.push((prevBot + r.top + off) / 2);
    for (const t of r.ts) {
      sh[t.id] = off;
      d = Math.max(d, wrapBlock(t).length * t.size * t.lh - textH0(t));
      cut = Math.max(cut, t.cut ?? t.y0 + textH0(t));
    }
    if (d > 0.01) { cuts.push({ y: Math.min(cut, b.h - 0.3), d }); off += Math.max(0, d); }
    prevBot = r.bot + off;
  }
  cuts.sort((p, q) => p.y - q.y);
  return { sh, cuts, splits, h: b.h + off };
}
const blockH = (b) => (b.type === 'band' ? bandLayout(b).h : b.h);
const edited = (t) => t.text !== t.orig || !!t.restyled;
// 変換したときの文字の高さ（大きさを変えても、伸ばす量はここから測る）
const textH0 = (t) => t.h0 ?? t.n0 * t.size * t.lh;

// 文字の単位：ふつうの段落ブロックそのもの、または帯の中の文字
function textUnits(f) {
  const out = [];
  for (const b of f.blocks) {
    if (b.type === 'text') out.push({ t: b, blk: b });
    else if (b.type === 'band') for (const t of b.texts) out.push({ t, blk: b });
  }
  return out;
}
// 添削を頼んだ文字（ids）が入っている文書
const flowWith = (ids) => Object.values(S.flows).find((f) => textUnits(f).some((u) => ids.has(u.t.id)));
const findText = (f, id) => textUnits(f).find((u) => u.t.id === id) || null;
// 1つの切れ端（ページの中の1ブロック分）に入っている文字の位置
function placements(fr) {
  const b = fr.b;
  if (fr.lines) return [{ t: fr.t || b, top: fr.y, from: fr.from, to: fr.to, lines: fr.lines }];
  if (b.type !== 'band') return [];
  const L = bandLayout(b);
  const by = fr.y - (fr.c0 || 0);
  return b.texts.filter((t) => {
    // ページをまたいで分かれた表は、その切れ端に入っている文字だけ
    if (fr.c0 == null) return true;
    const top = t.y0 + (L.sh[t.id] || 0);
    return top >= fr.c0 - 0.5 && top < fr.c1 - 0.5;
  }).map((t) => {
    const lines = wrapBlock(t);
    return { t, top: by + t.y0 + (L.sh[t.id] || 0), from: 0, to: lines.length, lines };
  });
}

// ブロックをページに流し込む。戻り値はページごとの [{ b, y, h, from, to, lines }]
// ページの頭のブロックは breakBefore（ページの区切り）と lead（頭の余白）を持つ。どのページも自分の中身を持っていて、
// ほかのページで足しても抜いても動かない。中身が1ページに入りきらなくなったら、間隔と下の余白を詰めて収め、
// それでも入らない分だけを次のページの頭へ送る
const MIN_GAP = 0.4; // 間隔は、元の4割まで詰めてよい
const MIN_BOTTOM = 36; // 下の余白は、ここまで詰めてよい（pt。ページ番号の入る分は残す）
function flowLayout(f) {
  if (!f.paged) pinPages(f);
  return flowLayoutRaw(f);
}
// ふつうの段落の帯で、文字を直したもの。文字として流し込む（長くなったら次のページへ続く）
const plainEdit = (b) => (b.type === 'band' && b.plain && b.texts[0] && edited(b.texts[0]) ? b.texts[0] : null);
// plain：詰めずに並べる。old：前の版の区切り方（pg = 何ページ目の頭か）で、詰めずに並べる
function flowLayoutRaw(f, { plain = false, old = false } = {}) {
  const bs = f.blocks;
  const bottom = f.H - f.m.b;
  const spare = Math.max(0, f.m.b - MIN_BOTTOM);
  const parts = [[]];
  const page = () => parts[parts.length - 1];
  let y = f.m.t;
  let q = 0; // このページの詰め具合（0 = そのまま、1 = いちばん詰める）
  const low = () => bottom + spare * q;
  const gapOf = (b, top) => ((top ? b.lead : b.gap) || 0) * (1 - (1 - MIN_GAP) * q);
  let n = 0;
  const rank = bs.map((b, i) => (i && b.breakBefore ? ++n : n));
  // このブロックの前でページを変えるか。前のページからあふれて、もうその番号のページに来ているときは、変えずに続ける
  const turns = (i) => bs[i].hardBreak || (bs[i].breakBefore && parts.length - 1 < (old ? bs[i].pg ?? Infinity : rank[i]));
  const sizes = new Map();
  const size = (b) => {
    if (sizes.has(b)) return sizes.get(b);
    const t = b.type === 'text' ? b : plainEdit(b);
    let r = { h: 0, up: 0, tail: 0 };
    if (!t) r.h = blockH(b);
    else {
      const lines = wrapBlock(t), lh = t.size * t.lh;
      r = { t, lines, lh, h: lines.length * lh, up: 0, tail: 0 };
      if (t !== b) { r.up = Math.max(0, t.y0); r.tail = Math.max(0, b.h - t.y0 - t.n0 * lh); }
    }
    sizes.set(b, r);
    return r;
  };
  // 見出しは、次のブロックの頭と同じページに置く（ページの最後に見出しだけが残らないように）
  const body = bodySize(f);
  const isHead = (b) => {
    const t = b.type === 'text' ? b : b.type === 'band' && b.texts.length === 1 ? b.texts[0] : null;
    if (!t || !t.text.trim()) return false;
    const r = t.size / body;
    const lv = t.level || (r > 1.07 || (t.bold && r > 0.99) ? 'h' : 'p');
    return lv !== 'p' && wrapBlock(t).length <= 2;
  };
  const headH = (b) => {
    if (b.type === 'text') return b.size * b.lh;
    if (b.type !== 'band') return b.h;
    const L = bandLayout(b);
    return L.splits.find((v) => v > 1) ?? L.h;
  };
  // ページの頭で、そのページをどれだけ詰めるかを決める。i 番目のブロック（分かれた続きなら残りの高さ rest）から
  // 次の区切りの手前までが収まるように詰める。いちばん詰めても入らないときは、残せるだけ残せるように詰める。
  // ただし、あふれる分が半ページより多いとき（長い文章を入れたときなど）は、詰めずにふつうに流す
  const squeeze = (i, rest) => {
    q = 0;
    if (plain || old) return;
    const room = bottom - f.m.t;
    // 高さ h と間隔の合計 g を収めるのに要る詰め具合（1 を超えたら入らない）
    const need = (h, g) => { const over = h + g - room; return over <= 0.5 ? 0 : over / (g * (1 - MIN_GAP) + spare); };
    const at = []; // ブロックごとの、上の端の高さ・そこまでの間隔の合計・そこまで収めるのに要る詰め具合
    let h = 0, g = 0, most = 0, stay = i - 1, k = i;
    for (; k < bs.length && (k === i || !turns(k)); k++) {
      const z = size(bs[k]);
      const cont = k === i && rest != null;
      if (!cont) g += (k > i ? bs[k].gap : bs[k].lead) || 0;
      const top = h + (cont ? 0 : z.up), end = top + (cont ? rest : z.h);
      most = Math.max(most, need(end, g));
      at.push({ top, g, most });
      if (most <= 1) stay = k;
      h = end + z.tail;
    }
    if (stay === k - 1) { q = most; return; }
    if (stay < i || h + g * MIN_GAP - room - spare > room / 2) return;
    // 入りきらないのが表なら、行のあいだで分けて、残せる行まで残す（頭の1行だけは残さない）
    const next = bs[stay + 1], a = at[stay + 1 - i];
    if (next.type === 'band' && !size(next).t) {
      const row = bandLayout(next).splits.filter((v) => v > 1).slice(1).filter((v) => need(a.top + v, a.g) <= 1).pop();
      if (row != null) { q = Math.max(at[stay - i].most, need(a.top + row, a.g)); return; }
    }
    while (stay > i && isHead(bs[stay])) stay--;
    q = at[stay - i].most;
  };
  const newPage = (i, rest) => { page().tight = q; parts.push([]); y = f.m.t; squeeze(i, rest); };
  if (bs.length) squeeze(0);
  bs.forEach((b, i) => {
    if (page().length && turns(i)) newPage(i);
    // ページの頭では前との間をあけず、そのページの頭の余白だけを使う
    let gap = gapOf(b, !page().length);
    const z = size(b);
    const next = bs[i + 1];
    if (page().length && next && !turns(i + 1) && isHead(b)) {
      const need = gap + z.up + z.h + z.tail + gapOf(next) + headH(next);
      if (y + need > low() + 0.5 && need - gap <= bottom - f.m.t) { newPage(i); gap = gapOf(b, true); }
    }
    if (!z.t) {
      // 表などの帯が入りきらないときは、行と行のあいだで分けて、続きを次のページへ送る
      const L = b.type === 'band' && y + gap + z.h > low() + 0.5 ? bandLayout(b) : null;
      if (!L) {
        if (y + gap + z.h > low() + 0.5 && page().length) { newPage(i); gap = gapOf(b, true); }
        page().push({ b, y: y + gap, h: z.h });
        y += gap + z.h;
        return;
      }
      let c0 = 0;
      while (c0 < z.h - 0.01) {
        const room = low() - (y + gap);
        let c = null;
        if (z.h - c0 > room + 0.5) {
          c = L.splits.filter((v) => v > c0 + 1 && v - c0 <= room + 0.5).pop();
          // 表の頭の1行（見出しの行）だけがページの最後に残るときは、表ごと次のページへ送る
          if (c != null && c0 === 0 && page().length && c === L.splits.find((v) => v > 1)) c = null;
          if (c == null && page().length) { newPage(i, c0 ? z.h - c0 : undefined); gap = c0 ? 0 : gapOf(b, true); continue; }
        }
        const end = c ?? z.h;
        page().push(c0 || c != null ? { b, y: y + gap, h: end - c0, c0, c1: end } : { b, y: y + gap, h: z.h });
        y += gap + end - c0;
        c0 = end;
        if (c != null) { newPage(i, z.h - c0); gap = 0; }
      }
      return;
    }
    const { t, lines, lh } = z;
    gap += z.up;
    // 段落が今のページに少しだけ入りきらないときは、途中で切らずに丸ごと次のページへ送る
    if (page().length && y + gap + z.h > low() + 0.5 && z.h <= bottom - f.m.t) { newPage(i); gap = gapOf(b, true) + z.up; }
    let j = 0;
    while (j < lines.length) {
      const y0 = y + gap;
      let fit = Math.floor((low() - y0 + 0.5) / lh);
      if (fit <= 0 && page().length) { newPage(i, (lines.length - j) * lh); gap = 0; continue; }
      fit = Math.max(1, fit);
      const m = Math.min(fit, lines.length - j);
      page().push({ b, t: t === b ? undefined : t, y: y0, h: m * lh, from: j, to: j + m, lines });
      y = y0 + m * lh;
      j += m;
      gap = 0;
      if (j < lines.length) newPage(i, (lines.length - j) * lh);
    }
    if (z.tail) y = Math.min(low(), y + z.tail);
  });
  page().tight = q;
  return parts;
}

/* ----- ページごとの中身 ----- */
// その切れ端が、ブロックの始まりか（前のページからの続きではないか）
const starts = (fr) => !fr.from && !fr.c0;
// ブロックが何ページ目から始まって、何ページ目で終わるか（画面の並びで、0から）
const partOf = (parts, b) => parts.findIndex((p) => p.some((fr) => fr.b === b));
const lastPartOf = (parts, b) => parts.findLastIndex((p) => p.some((fr) => fr.b === b));
// 前の版で作った編集モードのページは、いまのページの分かれ方のまま、ページごとの中身に分けておく
function pinPages(f) {
  const first = f.blocks[0];
  if (first && first.lead == null) {
    first.lead = first.gap || 0;
    first.gap = f.blocks.length > 1 ? median(f.blocks.slice(1).map((b) => b.gap || 0)) : 0;
  }
  const heads = new Set(flowLayoutRaw(f, { old: true }).slice(1).map((p) => p.find(starts)?.b));
  for (const b of f.blocks) { b.breakBefore = heads.has(b); delete b.pg; }
  f.paged = true;
}
// f.blocks を、区切りでページごとに分ける
function pageLists(f) {
  const out = [];
  f.blocks.forEach((b, i) => {
    if (!i || b.breakBefore) out.push({ lead: b.lead || 0, bs: [] });
    out[out.length - 1].bs.push(b);
  });
  return out;
}
// ページごとに分けた並びを f.blocks に戻す。区切りと頭の余白は、そのページの頭になったブロックに持たせる
function setPageLists(f, pages) {
  const ps = pages.map((p) => {
    // ほかのブロックが入ったら、白紙のページを残すための空の段落はいらない
    const real = p.bs.filter((b) => !isHolder(b));
    return { ...p, bs: real.length ? real : p.bs.slice(0, 1) };
  }).filter((p) => p.bs.length);
  ps.forEach((p, i) => p.bs.forEach((b, j) => {
    // 頭でなくなったブロックの余白は消す（あふれて自分で頭に来ているブロックの余白は、そのまま残す）
    if (j && (b.breakBefore || b === f.blocks[0])) b.lead = 0;
    b.breakBefore = i > 0 && !j;
    if (!j) b.lead = p.lead;
  }));
  f.blocks = ps.flatMap((p) => p.bs);
}
// 白紙のページを残しておくための、空の段落（クリックして文字を入れると、ふつうの段落になる）
const newHolder = (f) => ({ ...newTextBlock(f), orig: '', holder: true });
const isHolder = (b) => !!b.holder && !b.text.trim();
// ブロックを抜いた、ページごとの並び（中身がなくなったページも、空のまま残る）。
// 改ページのブロックを抜くときは、後ろのブロックが前のページへ上がらないように、改ページを次のブロックに引き継ぐ
function takeOut(f, ids) {
  return pageLists(f).map((p) => {
    let hard = false;
    const bs = p.bs.filter((b) => {
      if (ids.has(b.id)) { hard ||= !!b.hardBreak; return false; }
      if (hard) { b.hardBreak = true; hard = false; }
      return true;
    });
    return { ...p, bs, head: p.bs[0] };
  });
}
// 抜いたブロックを、at の場所に入れる。at は { page: 画面で何ページ目か, before か after: となりのブロック }。
// となりがなければ、最後に新しいページを作って入れる
function putIn(pages, moving, at) {
  const nb = at.before || at.after;
  const i = nb ? pages.findIndex((p) => p.bs.includes(nb)) : -1;
  if (i < 0) { pages.push({ lead: 0, bs: moving }); return; }
  const { bs } = pages[i];
  const j = bs.indexOf(nb) + (at.before ? 0 : 1);
  if (i < at.page && j > 0) {
    // 前のページからあふれてきた所や、改ページの後ろに入れるとき：ここから下を、このページの中身にする
    if (at.before) nb.hardBreak = false;
    const rest = [...moving, ...bs.splice(j)];
    if (pages[i + 1]) pages[i + 1].bs.unshift(...rest);
    else pages.push({ lead: 0, bs: rest });
    return;
  }
  if (at.before && nb.hardBreak) { nb.hardBreak = false; moving[0].hardBreak = true; }
  bs.splice(j, 0, ...moving);
}
// 中身がなくなるページに画像やはんこが重ねてあるときは、一緒に消えないように、白紙のページとして残す
function keepPages(f, pages, parts) {
  for (const p of pages) {
    if (!p.bs.length && p.head && partItem(f, partOf(parts, p.head)).anns?.length) p.bs.push(newHolder(f));
  }
}
// 中身がなくなったページを一覧からも外して、後ろのページの番号を詰める（書き込みが、別のページの上に残らないように）。
// parts は抜く前の画面の並び、pages は抜いたあとのページごとの並び。戻り値は、外したページ（抜く前の番号）
function dropParts(f, parts, pages, ids) {
  const bare = parts.map((p, i) => (p.every((fr) => ids.has(fr.b.id)) ? i : -1)).filter((i) => i >= 0);
  const empty = new Set(pages.filter((p) => !p.bs.length && p.head).map((p) => partOf(parts, p.head)));
  const gone = bare.filter((i) => empty.has(i));
  // あふれた分だけのページは、ページが減ったときだけ外す
  const less = parts.length - gone.length - flowLayout(f).length;
  if (less > 0) gone.push(...bare.filter((i) => !empty.has(i)).slice(0, less));
  if (!gone.length) return gone;
  const cur = curItem();
  S.pages = S.pages.filter((p) => {
    const out = p.flowOf === f.id && gone.includes(p.part);
    if (out) S.selected.delete(p.key);
    return !out;
  });
  for (const p of S.pages) if (p.flowOf === f.id) p.part -= gone.filter((g) => g < p.part).length;
  const at = S.pages.indexOf(cur);
  S.cur = Math.max(0, Math.min(at < 0 ? S.cur : at, S.pages.length - 1));
  staleList = true;
  return gone;
}
// ブロックを消す。whole はページごと消すとき（重ねてある画像やはんこも一緒に消える）
function removeBlocks(f, ids, whole = false) {
  const parts = flowLayout(f);
  const pages = takeOut(f, ids);
  if (!whole) keepPages(f, pages, parts);
  setPageLists(f, pages);
  if (f.blocks.length) dropParts(f, parts, pages, ids);
}
// 画面で見えているとおりの、ページごとの中身（前のページからあふれてきたものも、いまあるページの中身とみなす）
function sheetLists(f) {
  return flowLayout(f).map((p) => {
    const bs = p.length ? p.filter(starts).map((fr) => fr.b) : [newHolder(f)];
    const top = p[0] && starts(p[0]) ? p[0].b : null;
    if (top) top.hardBreak = false; // ページの区切りになるので、改ページはいらない
    return { lead: top?.lead || 0, bs };
  });
}
// 左の一覧でページを並べ替えたら、編集モードの文書の中身も同じ順番にする
function orderFlow(f) {
  const items = S.pages.filter((p) => p.flowOf === f.id);
  if (items.every((p, i) => p.part === i)) return;
  const lists = sheetLists(f);
  setPageLists(f, items.map((p) => lists[p.part]).filter(Boolean));
  items.forEach((p, i) => { p.part = i; });
  syncFlowPages(f.id);
}
// となり合う同じ大きさのページは、1つの文書にまとめる（別々に編集モードにしたページのあいだでも、ブロックを動かせるように）
function joinFlows() {
  for (let i = 1; i < S.pages.length; i++) {
    const g = flowOf(S.pages[i - 1]), f = flowOf(S.pages[i]);
    if (!g || !f || g === f || Math.abs(g.W - f.W) >= 1 || Math.abs(g.H - f.H) >= 1) continue;
    if (g.versions?.length && f.versions?.length) continue; // 添削の版がどちらにもあるときは、混ざらないように分けておく
    const dirty = editStart && [g, f].some((x) => x.id in editStart && editSig({ [x.id]: 1 })[x.id] !== editStart[x.id]);
    const t = Math.min(g.m.t, f.m.t);
    const lists = {};
    for (const x of [g, f]) {
      lists[x.id] = sheetLists(x);
      for (const p of lists[x.id]) p.lead += x.m.t - t;
    }
    const items = S.pages.filter((p) => p.flowOf === g.id || p.flowOf === f.id);
    g.m = { t, b: Math.min(g.m.b, f.m.b) };
    g.left = Math.min(g.left ?? 56, f.left ?? 56);
    g.right = Math.max(g.right ?? g.W - 56, f.right ?? f.W - 56);
    setPageLists(g, items.map((p) => lists[p.flowOf][p.part]).filter(Boolean));
    items.forEach((p, k) => { p.flowOf = g.id; p.part = k; });
    g.src = [...g.src, ...f.src];
    g.marks = [...(g.marks || []), ...(f.marks || [])];
    if (f.versions?.length) { g.versions = f.versions; g.curVer = f.curVer; }
    delete S.flows[f.id];
    if (editStart) {
      delete editStart[f.id];
      editStart[g.id] = dirty ? '' : editSig({ [g.id]: 1 })[g.id];
    }
  }
}
// 並べ替えても、ページの区切りは同じ場所（前から何番目か）に残す
function reorderBlocks(f, next) {
  const at = f.blocks.map((b, i) => [!!b.breakBefore, !i || b.breakBefore ? b.lead || 0 : 0]);
  next.forEach((b, i) => { [b.breakBefore, b.lead] = at[i]; });
  f.blocks = next;
}

const imgCache = new Map();
function assetImg(id) {
  if (!imgCache.has(id)) imgCache.set(id, loadImg(S.assets[id]));
  return imgCache.get(id);
}

function drawLines(ctx, p, scale) {
  const b = p.t;
  const lh = b.size * b.lh;
  ctx.font = blockFont(b, b.size * scale);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = b.color || '#000000';
  for (let i = p.from; i < p.to; i++) {
    const s = p.lines[i].s.replace(/\s+$/, '');
    const x = lineX(b, s, p.lines[i].ind);
    const yy = (p.top + (i - p.from + 0.5) * lh) * scale;
    ctx.fillText(s, x * scale, yy);
    if (b.underline && s) ctx.fillRect(x * scale, yy + b.size * 0.62 * scale, textW(b, s) * scale, Math.max(1, b.size * 0.06 * scale));
  }
}
const drawTextFrag = (ctx, fr, scale) => drawLines(ctx, placements(fr)[0], scale);

// 帯を描く。直していなければ元の絵をそのまま、直した文字だけ下地の上に描き直す
async function drawBand(ctx, fr, scale, skip) {
  if (fr.c0 != null) {
    // ページをまたいで分かれた切れ端：帯全体を、その切れ端の範囲だけ見えるように描く
    ctx.save();
    ctx.beginPath();
    ctx.rect(-1e5, fr.y * scale, 2e5, fr.h * scale);
    ctx.clip();
    await drawBand(ctx, { ...fr, y: fr.y - fr.c0, c0: undefined, c1: undefined }, scale, skip);
    ctx.restore();
    return;
  }
  const b = fr.b, y = fr.y;
  const src = await assetImg(b.src);
  const L = bandLayout(b);
  if (!L.cuts.length && !b.texts.some((t) => edited(t) || t.id === skip)) {
    ctx.drawImage(src, b.x * scale, y * scale, b.w * scale, b.h * scale);
    return;
  }
  const bg = await assetImg(b.bg);
  const s = bg.width / b.w;
  const X = b.x * scale, Wd = b.w * scale;
  let prev = 0, off = 0;
  const seg = (a, z) => {
    if (z - a < 0.01) return;
    ctx.drawImage(bg, 0, a * s, bg.width, (z - a) * s, X, (y + a + off) * scale, Wd, (z - a) * scale + 0.6);
  };
  for (const c of L.cuts) {
    seg(prev, c.y);
    // 切れ目の1列を伸ばして、罫線や背景の色ごと高さを足す
    ctx.drawImage(bg, 0, Math.min(bg.height - 1, Math.floor(c.y * s)), bg.width, 1, X, (y + c.y + off) * scale, Wd, c.d * scale + 0.6);
    off += c.d;
    prev = c.y;
  }
  seg(prev, b.h);
  for (const p of placements(fr)) {
    const t = p.t;
    if (t.id === skip) continue;
    if (!edited(t)) {
      const d = L.sh[t.id] || 0;
      for (const bx of t.boxes) {
        ctx.drawImage(src, bx.x * s, bx.y * s, bx.w * s, bx.h * s, (b.x + bx.x) * scale, (y + bx.y + d) * scale, bx.w * scale, bx.h * scale);
      }
    } else drawLines(ctx, p, scale);
  }
}

// 添削で変わった部分の位置（pt）。文字が消えただけのところは細い印にする
function markRects(item) {
  const f = flowOf(item);
  if (!f?.marks?.length) return [];
  const res = [];
  for (const fr of flowLayout(f)[item.part] || []) {
    for (const p of placements(fr)) {
      const b = p.t;
      const lh = b.size * b.lh;
      for (const m of f.marks) {
        if (m.bid !== b.id) continue;
        for (let i = p.from; i < p.to; i++) {
          const L = p.lines[i];
          const ls = L.start, le = L.start + L.s.length;
          const x0 = lineX(b, L.s.replace(/\s+$/, ''), L.ind);
          const yTop = p.top + (i - p.from) * lh + (lh - b.size * 1.2) / 2;
          if (m.start === m.end) {
            if (m.start >= ls && m.start <= le && !(m.start === le && i + 1 < p.to && p.lines[i + 1].start === le)) {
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

// 編集モードのページを pdf.js のページと同じ形で扱えるようにする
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
        for (const fr of flowLayout(f)[item.part] || []) {
          if (fr.b.id === opts.skip || (fr.t && fr.t.id === opts.skip)) continue;
          if (fr.b.type === 'img') {
            const img = await assetImg(fr.b.src).catch(() => null);
            if (stop) break;
            if (img) ctx.drawImage(img, fr.b.x * scale, fr.y * scale, fr.b.w * scale, fr.b.h * scale);
          } else if (fr.b.type === 'band' && !fr.lines) {
            await drawBand(ctx, fr, scale, opts.skip).catch((err) => console.error(err));
            if (stop) break;
          } else drawTextFrag(ctx, fr, scale);
        }
        if (opts.marks && !stop) paintMarks(ctx, item, scale);
        if (stop) {
          const e = new Error('cancelled');
          e.name = 'RenderingCancelledException';
          throw e;
        }
      })();
      return { promise, cancel() { stop = true; } };
    },
    getTextContent: async () => ({
      items: (flowLayout(f)[item.part] || []).flatMap((fr) => placements(fr))
        .map((p) => ({ str: p.lines.slice(p.from, p.to).map((l) => l.s).join('') })),
    }),
  };
}

// 流し込んだ結果に合わせて、ページの枚数を増やしたり減らしたりする。
// 戻り値は、左のページ一覧を作り直す必要があるか（作り直すまで true のまま）
let staleList = false;
function syncFlowPages(id) {
  const f = S.flows[id];
  const n = Math.max(1, flowLayout(f).length);
  const curKey = curItem()?.key;
  for (let k = S.pages.length - 1; k >= 0; k--) {
    const p = S.pages[k];
    if (p.flowOf === id && p.part >= n) {
      S.pages.splice(k, 1);
      S.selected.delete(p.key);
      staleList = true;
    }
  }
  for (let part = 0; part < n; part++) {
    if (S.pages.some((p) => p.flowOf === id && p.part === part)) continue;
    const prev = S.pages.findIndex((p) => p.flowOf === id && p.part === part - 1);
    S.pages.splice(prev + 1, 0, { key: `${id}-p${uid++}`, flowOf: id, part, blank: { w: f.W, h: f.H }, rot: 0, anns: [] });
    staleList = true;
  }
  const ci = S.pages.findIndex((p) => p.key === curKey);
  S.cur = ci >= 0 ? ci : Math.max(0, Math.min(S.cur, S.pages.length - 1));
  for (const p of S.pages) if (p.flowOf === id) thumbCache.delete(p.key);
  return staleList;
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
  const k = BAND_K; // 色を拾ったり画像として切り出したりするための解像度
  const vp = pdfPage.getViewport({ scale: k, rotation: R });
  const mk = (noText) => {
    const c = document.createElement('canvas');
    c.width = Math.ceil(vp.width);
    c.height = Math.ceil(vp.height);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    // 文字を描かないようにして、罫線・背景・図だけの絵を作る（文字を直したときの下地）
    if (noText) { ctx.fillText = () => {}; ctx.strokeText = () => {}; }
    return { c, ctx };
  };
  const full = mk(false), bare = mk(true);
  await pdfPage.render({ canvasContext: full.ctx, viewport: vp }).promise;
  await pdfPage.render({ canvasContext: bare.ctx, viewport: vp }).promise;
  const PW = full.c.width, PH = full.c.height;
  const px = full.ctx.getImageData(0, 0, PW, PH).data;
  const bimg = bare.ctx.getImageData(0, 0, PW, PH);
  const bx = bimg.data;
  const lines = item.blank ? [] : await pageLines(pdfPage, vp1);
  const dark = (d, p) => d[p] < 200 || d[p + 1] < 200 || d[p + 2] < 200;
  const clampX = (x) => Math.max(0, Math.min(PW - 1, Math.round(x)));
  const clampY = (y) => Math.max(0, Math.min(PH - 1, Math.round(y)));

  for (const l of lines) {
    // 行の中でいちばん濃い点の色を、その行の文字の色とみなす
    let best = -1, col = '#000000';
    for (let y = clampY(l.y1 * k); y < clampY(l.y2 * k); y++) {
      for (let x = clampX(l.x1 * k); x < clampX(l.x2 * k); x++) {
        const p = (y * PW + x) * 4;
        const d = 765 - px[p] - px[p + 1] - px[p + 2];
        if (d > best) { best = d; col = `#${((1 << 24) | (px[p] << 16) | (px[p + 1] << 8) | px[p + 2]).toString(16).slice(1)}`; }
      }
    }
    l.color = best > 600 ? '#000000' : col;
    let name = '';
    try { name = pdfPage.commonObjs.get(l.fontName)?.name || ''; } catch { /* 読み込まれていないフォント */ }
    l.bold = /bold|black|heavy|semibold|demi|w[6-9]\b/i.test(name);
    l.named = l.bold || /regular|light|thin|book|medium|normal|roman|w[1-5]\b/i.test(name);
    if (/mincho|serif|明朝|times|georgia|garamond/i.test(name) && !/sans/i.test(name)) l.font = 'serif';
    else if (/gothic|sans|ゴシック|arial|helvetica|meiryo|kaku|yugoth|noto ?sans/i.test(name)) l.font = 'sans';
    // 文字の囲みの中に、文字なしの絵でも濃い所が残っていたら（文字が図形で描かれているPDF）、まわりの色で塗りつぶす
    let a = 0, rest = 0;
    const x1 = clampX((l.x1 - 0.5) * k), x2 = clampX((l.x2 + 0.5) * k), y1 = clampY(l.y1 * k), y2 = clampY(l.y2 * k);
    for (let y = y1; y < y2; y++) {
      for (let x = x1; x < x2; x++) {
        const p = (y * PW + x) * 4;
        if (dark(px, p)) { a++; if (dark(bx, p)) rest++; }
      }
    }
    // 線の太さ：横に続く濃い点の長さの中央値（縦の線の太さにあたる）を、文字の大きさで割る
    const runs = [];
    for (let y = y1; y < y2; y++) {
      let n = 0, peak = 0;
      for (let x = x1; x <= x2; x++) {
        const p = (y * PW + x) * 4;
        const c = x < x2 ? (765 - px[p] - px[p + 1] - px[p + 2]) / 765 : 0;
        if (c > 0.08) { n += c; peak = Math.max(peak, c); }
        else if (n) { if (peak > 0.5) runs.push(n / peak); n = 0; peak = 0; }
      }
    }
    l.stem = runs.length > 30 ? median(runs) / (l.size * k) : 0;
    if (a > 20 && rest > a * 0.6) {
      const ring = [];
      for (let x = x1; x < x2; x += 2) for (const y of [clampY(y1 - 2), clampY(y2 + 1)]) ring.push((y * PW + x) * 4);
      const pick = (o) => median(ring.map((p) => bx[p + o]));
      const r = pick(0), g = pick(1), bl = pick(2);
      for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) { const p = (y * PW + x) * 4; bx[p] = r; bx[p + 1] = g; bx[p + 2] = bl; }
    }
    // 行のすぐ左にある小さな点（図形で描かれた箇条書きの「・」）は、文字の「•」として取り込み、下地から消す
    if (!LIST_RE.test(l.str)) {
      let bx1 = PW, bx2 = -1, by1 = PH, by2 = -1;
      const X1 = clampX((l.x1 - l.size * 1.6) * k), X2 = clampX((l.x1 - l.size * 0.1) * k);
      for (let y = y1; y < y2; y++) {
        for (let x = X1; x < X2; x++) {
          if (dark(bx, (y * PW + x) * 4)) { bx1 = Math.min(bx1, x); bx2 = Math.max(bx2, x); by1 = Math.min(by1, y); by2 = Math.max(by2, y); }
        }
      }
      const bw = (bx2 - bx1 + 1) / k, bh = (by2 - by1 + 1) / k;
      if (bx2 >= 0 && bw < l.size * 0.6 && bh < l.size * 0.6 && bw > l.size * 0.1 && bh > l.size * 0.1 && Math.abs(bw - bh) < l.size * 0.25) {
        for (let y = by1 - 2; y <= by2 + 2; y++) for (let x = bx1 - 2; x <= bx2 + 2; x++) { const p = (clampY(y) * PW + clampX(x)) * 4; bx[p] = bx[p + 1] = bx[p + 2] = 255; }
        l.str = `• ${l.str}`;
        l.x1 = bx1 / k;
      }
    }
  }
  bare.ctx.putImageData(bimg, 0, 0);
  // フォント名で太さがわからない行は、線の太さがほかの行よりはっきり太いときだけ太字とみなす
  {
    const ls = lines.filter((l) => l.stem > 0);
    if (ls.length >= 3) {
      const st = ls.map((l) => l.stem).sort((p, q) => p - q);
      const base = st[Math.floor(st.length / 4)];
      for (const l of ls) if (!l.named && l.stem > base * 1.3) l.bold = true;
    }
  }

  // 罫線（横線）が間にあるかどうか（表のマスの区切りをまたいで段落をつながないため）
  const ruleBetween = (ya, yb, xa, xb) => {
    const x1 = clampX(xa * k), x2 = clampX(xb * k);
    for (let y = clampY(ya * k); y <= clampY(yb * k); y++) {
      let n = 0;
      for (let x = x1; x < x2; x++) if (dark(bx, (y * PW + x) * 4) || bx[(y * PW + x) * 4] < 235) n++;
      if (n > (x2 - x1) * 0.6) return true;
    }
    return false;
  };
  // 文字の左右で、色が変わる所（表のマスの線・背景の端）を探す
  const sameCol = (p, q) => Math.abs(bx[p] - bx[q]) + Math.abs(bx[p + 1] - bx[q + 1]) + Math.abs(bx[p + 2] - bx[q + 2]) < 40;
  const edge = (yPt, xPt, dir) => {
    const y = clampY(yPt * k);
    let x = clampX(xPt * k);
    const ref = (y * PW + x) * 4;
    for (; x > 0 && x < PW - 1; x += dir) if (!sameCol((y * PW + x) * 4, ref)) return x / k;
    return null;
  };

  // 字と字の間をあけた見出し（「履　歴　書」など）は、ばらばらの文字として取れるので1行にまとめる。
  // 間に罫線があるもの（表の隣のマス）や、長い行どうし（段組み）はまとめない
  {
    const short = (l) => l.str.replace(/\s/g, '').length <= 4;
    const borderIn = (x1, x2, ya, yb) => {
      for (let x = clampX(x1 * k); x < clampX(x2 * k); x++) {
        let n = 0;
        const Y1 = clampY(ya * k), Y2 = clampY(yb * k);
        for (let y = Y1; y < Y2; y++) if (dark(bx, (y * PW + x) * 4)) n++;
        if (n > (Y2 - Y1) * 0.6) return true;
      }
      return false;
    };
    lines.sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      for (let j = i + 1; j < lines.length; j++) {
        const r = lines[j];
        if (r.y1 > l.y2) break;
        if (Math.abs(r.base - l.base) > l.size * 0.2 || Math.abs(r.size - l.size) > l.size * 0.1 || r.x1 <= l.x2) continue;
        const gap = r.x1 - l.x2;
        if (gap > l.size * 5 || !(short(l) || short(r)) || l.bold !== r.bold) continue;
        if (lines.some((o) => o !== l && o !== r && Math.abs(o.base - l.base) < l.size * 0.3 && o.x1 > l.x2 && o.x1 < r.x1)) continue;
        if (borderIn(l.x2 + 0.5, r.x1 - 0.5, l.y1, l.y2)) continue;
        l.str = `${l.str}${'　'.repeat(Math.max(1, Math.round(gap / l.size)))}${r.str}`;
        l.x2 = r.x2;
        l.y1 = Math.min(l.y1, r.y1);
        l.y2 = Math.max(l.y2, r.y2);
        lines.splice(j, 1);
        j = i;
      }
    }
  }

  // 行を段落にまとめる（すぐ上の行と、書式がそろっていて横に重なり、間が近いもの）
  lines.sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1);
  const groups = [];
  for (const l of lines) {
    let hit = null;
    for (const g of groups) {
      const last = g.lines[g.lines.length - 1];
      const ok = l.font === last.font && l.bold === last.bold
        && Math.abs(l.size - last.size) <= last.size * 0.12 && colorDist(l.color, last.color) < 90
        && l.y1 - last.y2 < last.size * 0.9 && l.y1 >= last.y1 + last.size * 0.5
        && l.x1 < g.x2 - 1 && l.x2 > g.x1 + 1
        && !ruleBetween(last.y2, l.y1, Math.max(l.x1, g.x1), Math.min(l.x2, g.x2));
      if (ok) hit = g;
    }
    if (hit) {
      hit.lines.push(l);
      hit.x1 = Math.min(hit.x1, l.x1);
      hit.x2 = Math.max(hit.x2, l.x2);
      hit.y2 = Math.max(hit.y2, l.y2);
    } else groups.push({ lines: [l], x1: l.x1, x2: l.x2, y1: l.y1, y2: l.y2 });
  }
  const cl = lines.length ? Math.min(...lines.map((l) => l.x1)) : W * 0.1;
  const cr = lines.length ? Math.max(...lines.map((l) => l.x2)) : W * 0.9;

  // 何かが描かれている高さの範囲を、文字の段落の範囲と合わせて「帯」にする
  const iv = groups.map((g) => [g.y1, g.y2]);
  let run = null;
  for (let y = 0; y <= PH; y++) {
    let ink = false;
    if (y < PH) {
      let n = 0;
      for (let x = 0; x < PW; x++) {
        const p = (y * PW + x) * 4;
        if (px[p] < 245 || px[p + 1] < 245 || px[p + 2] < 245) { if (++n > 1) { ink = true; break; } }
      }
    }
    if (ink) { if (run && y - run[1] <= 2) run[1] = y + 1; else { if (run) iv.push([run[0] / k, run[1] / k]); run = [y, y + 1]; } }
  }
  if (run) iv.push([run[0] / k, run[1] / k]);
  iv.sort((a, b) => a[0] - b[0]);
  const spans = [];
  for (const [a, b] of iv) {
    const s = spans[spans.length - 1];
    if (s && a < s[1] + 2) s[1] = Math.max(s[1], b);
    else spans.push([a, b]);
  }
  spans.forEach((s, i) => {
    const up = i ? (s[0] - spans[i - 1][1]) / 2 : s[0];
    const down = i < spans.length - 1 ? (spans[i + 1][0] - s[1]) / 2 : H - s[1];
    s[0] = Math.max(0, s[0] - Math.min(1.5, up));
    s[1] = Math.min(H, s[1] + Math.min(1.5, down));
  });

  const crop = (canvas, y1, y2, x1 = 0, x2 = W) => {
    const cc = document.createElement('canvas');
    cc.width = Math.max(1, Math.round((x2 - x1) * k));
    cc.height = Math.max(1, Math.round((y2 - y1) * k));
    cc.getContext('2d').drawImage(canvas, Math.round(x1 * k), Math.round(y1 * k), cc.width, cc.height, 0, 0, cc.width, cc.height);
    let url = cc.toDataURL('image/png');
    if (url.length > 1.5e6) url = cc.toDataURL('image/jpeg', 0.9);
    const id = `img${uid++}`;
    S.assets[id] = url;
    return id;
  };
  const join = (a, b) => (/[A-Za-z0-9,.;:!?)'"]$/.test(a) && /^[A-Za-z0-9("']/.test(b) ? `${a} ${b}` : a + b);

  const blocks = [];
  for (const [y1, y2] of spans) {
    const gs = groups.filter((g) => (g.y1 + g.y2) / 2 >= y1 && (g.y1 + g.y2) / 2 < y2);
    const band = { id: `b${uid++}`, type: 'band', k, x: 0, w: W, h: y2 - y1, top: y1, bottom: y2, texts: [] };
    for (const g of gs) {
      const ls = g.lines;
      const base = ls.map((l) => l.base);
      const pitch = ls.length > 1 ? median(base.slice(1).map((v, i) => v - base[i])) : 0;
      const size = median(ls.map((l) => l.size));
      const lh = pitch ? Math.max(1.05, Math.min(2.6, pitch / size)) : 1.5;
      const first = ls[0];
      const mid = first.base - size * 0.35;
      // マスの左右の端（なければ本文の幅）
      const eL = edge(mid, g.x1 - 1.2, -1), eR = edge(mid, g.x2 + 1.2, 1);
      const inCell = eL != null;
      const L = eL ?? Math.min(cl, g.x1);
      const Rr = eR ?? Math.max(cr, g.x2);
      const padR = inCell ? g.x1 - L : 0;
      // 行の終わりが早い・右寄せや中央寄せ・箇条書き・字下げのところは改行にする
      let text = first.str.trim();
      for (let i = 1; i < ls.length; i++) {
        const prev = ls[i - 1], l = ls[i];
        const hard = prev.x1 - L > size * 2.5 || prev.x2 < Rr - padR - prev.size * 1.5
          || BULLET.test(l.str.trim()) || l.x1 > g.x1 + l.size * 0.8;
        text = hard ? `${text}\n${l.str.trim()}` : join(text, l.str.trim());
      }
      const t = {
        id: `t${uid++}`, text, orig: text, size: Math.round(size * 10) / 10, font: first.font, bold: first.bold,
        color: first.color, lh, align: 'left', x: g.x1, w: 0,
      };
      const pad = Math.min(4, Math.max(1.5, (g.x1 - L) * 0.8));
      const need = Math.max(...ls.map((l) => textW(t, l.str.trim()))) + 1;
      const cw = Rr - L, mx = (g.x1 + g.x2) / 2;
      // 字間をあけた見出しは右に少し余白が残るので、中央寄せの見分けは文字の大きさに合わせてゆるめる
      const centered = ls.every((l) => Math.abs((l.x1 + l.x2) / 2 - (L + Rr) / 2) < Math.max(3, size * 0.8)) && g.x1 - L > size * 1.5;
      const right = ls.every((l) => Math.abs(l.x2 - g.x2) < 2) && Rr - g.x2 < (inCell ? 8 : 3) && g.x1 - L > cw * 0.4;
      if (centered) { t.align = 'center'; t.x = L + pad; t.w = cw - pad * 2; }
      else if (right) { t.align = 'right'; t.w = g.x2 - (L + pad); t.x = L + pad; }
      else t.w = Rr - pad - g.x1;
      if (t.w < need) {
        if (t.align === 'center') { t.x = mx - need / 2; t.w = need; }
        else if (t.align === 'right') { t.x = g.x2 - need; t.w = need; }
        else t.w = need;
      }
      if (ls.length > 1 && first.x1 > g.x1 + size * 0.6 && /^[^\x00-\x7f]/.test(t.text)) { t.text = t.orig = `　${t.text}`; }
      t.y0 = mid - y1 - (lh * size) / 2;
      t.n0 = wrapBlock(t).length;
      t.boxes = ls.map((l) => ({ x: l.x1 - 1, y: l.y1 - y1 - 0.5, w: l.x2 - l.x1 + 2, h: l.y2 - l.y1 + 1 }));
      t.bottom = g.y2 - y1;
      band.texts.push(t);
    }
    // 同じ高さに並ぶ文字どうしは、枠が重ならないよう右の文字の手前までにする
    for (const t of band.texts) {
      const right = band.texts.filter((o) => o !== t && o.x > t.x + 1 && Math.abs(o.y0 - t.y0) < t.size).map((o) => o.x);
      if (right.length) {
        t.w = Math.max(textW(t, t.text.split('\n')[0]) + 1, Math.min(t.w, Math.min(...right) - 4 - t.x));
        t.n0 = wrapBlock(t).length;
      }
    }
    // 文字が増えたときに下地を伸ばす高さ（罫線をまたがない、いちばん何もない行）
    for (const t of band.texts) {
      const below = band.texts.filter((o) => o !== t && o.boxes[0].y > t.bottom - 0.5 && o.x < t.x + t.w && o.x + o.w > t.x).map((o) => o.boxes[0].y);
      const lim = Math.min(band.h - 0.3, ...below);
      let bestY = t.bottom, bestN = Infinity;
      for (let y = Math.ceil((y1 + t.bottom) * k); y < Math.floor((y1 + lim) * k); y++) {
        let n = 0;
        for (let x = 0; x < PW; x++) if (bx[(y * PW + x) * 4] < 245 || bx[(y * PW + x) * 4 + 2] < 245) n++;
        if (n < bestN) { bestN = n; bestY = y / k - y1; }
      }
      t.cut = Math.max(t.bottom, bestY);
      delete t.bottom;
    }
    // 文字が1つだけで、ほかに何も描かれていない帯（ふつうの段落）は、直したらページをまたいで流せるようにする
    if (band.texts.length === 1) {
      let ink = 0;
      for (let y = clampY(y1 * k); y < clampY(y2 * k) && ink < 3; y++) {
        for (let x = 0; x < PW; x++) { const p = (y * PW + x) * 4; if (bx[p] < 245 || bx[p + 1] < 245 || bx[p + 2] < 245) { ink++; break; } }
      }
      if (ink < 3) band.plain = true;
    }
    band.src = crop(full.c, y1, y2);
    band.bg = band.texts.length ? crop(bare.c, y1, y2) : band.src;
    blocks.push(band);
  }
  return { W, H, blocks, cl, cr };
}

// indices のページを編集モードにする。同じ大きさで続くページは1つの流れにまとめる
async function convertToFlow(indices) {
  closeEditor(true);
  indices = indices.filter((i) => !S.pages[i].flowOf).sort((a, b) => a - b);
  if (!indices.length) return;
  setSaved('ブロックに分けています…');
  const found = [];
  for (const item of indices.map((i) => S.pages[i])) {
    if (indices.length > 1) setSaved(`ブロックに分けています… ${found.length + 1} / ${indices.length}`);
    found.push({ key: item.key, r: await analyzePage(item) });
  }
  // 調べているあいだに消えたページや、ほかの所で編集モードになったページは除く
  const results = found.map(({ key, r }) => ({ r, i: S.pages.findIndex((p) => p.key === key && !p.flowOf) }))
    .filter((x) => x.i >= 0).map((x) => ({ ...x, item: S.pages[x.i] }));
  if (!results.length) { setSaved(''); return; }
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
    const tops = chain.filter((x) => x.r.blocks.length).map((x) => x.r.blocks[0].top);
    const bots = chain.filter((x) => x.r.blocks.length).map((x) => H - Math.max(...x.r.blocks.map((b) => b.bottom)));
    const clamp = (v) => Math.max(18, Math.min(H * 0.3, v));
    const m = { t: clamp(tops.length ? Math.min(...tops) : 56), b: clamp(bots.length ? Math.min(...bots) : 56) };
    // 下が空いているだけのページ（短い文書や最後のページ）で、下の余白が大きくなりすぎないようにする
    m.b = Math.min(m.b, Math.max(m.t, 40));
    const cls = chain.filter((x) => x.r.blocks.length);
    const left = cls.length ? Math.min(...cls.map((x) => x.r.cl)) : 56;
    const right = cls.length ? Math.max(...cls.map((x) => x.r.cr)) : W - 56;
    const f = { id: `f${uid++}`, W, H, m, left, right, paged: true, blocks: [], marks: [], versions: [], src: chain.map((x) => structuredClone(x.item)) };
    // 段落どうしのふつうの間隔（下で top/bottom を消す前に測っておく）
    const gs = chain.flatMap((c) => c.r.blocks.slice(1).map((q, qi) => q.top - c.r.blocks[qi].bottom)).filter((v) => v >= 0 && v < H / 4);
    const normalGap = gs.length ? median(gs) : 6;
    chain.forEach((x, pi) => {
      let prevBottom = m.t;
      x.r.blocks.forEach((b, j) => {
        // ページの頭のブロックは、元のページの頭の余白（lead）を持つ。gap は、前のページからあふれた文字の後ろに続いたときの間隔
        b.lead = j ? 0 : Math.max(0, b.top - m.t);
        b.gap = j ? Math.max(0, b.top - prevBottom) : normalGap;
        b.breakBefore = !j && pi > 0;
        prevBottom = b.bottom;
        delete b.top;
        delete b.bottom;
        f.blocks.push(b);
      });
      // 白紙のページも、そのまま残す
      if (!x.r.blocks.length) f.blocks.push({ ...newHolder(f), breakBefore: pi > 0 });
    });
    // 画面のフォントで少し長くなって、元のページに収まらないときは、下の余白を少し詰める
    const even = () => {
      const ps = flowLayoutRaw(f, { plain: true });
      return ps.length === chain.length && ps.every((q, i) => !i || (starts(q[0]) && q[0].b.breakBefore));
    };
    while (!even() && f.m.b > 4) f.m.b -= 1;
    S.flows[f.id] = f;
    // 編集モードの「終わる」で、変換したときの中身と比べられるようにしておく
    if (editStart) editStart[f.id] = editSig({ [f.id]: 1 })[f.id];
    // 元のページを取り除き、その場所に編集モードのページを入れる
    const at = S.pages.indexOf(chain[0].item);
    const keys = new Set(chain.map((x) => x.item.key));
    S.pages = S.pages.filter((p) => !keys.has(p.key));
    S.pages.splice(at, 0, { key: `${f.id}-p${uid++}`, flowOf: f.id, part: 0, blank: { w: W, h: H }, rot: 0, anns: [] });
    if (keys.has(curKey)) newCur = { fid: f.id, part: chain.findIndex((x) => x.item.key === curKey) };
    syncFlowPages(f.id);
    // 元のページの書き込みは、同じ番目のページに残す
    chain.forEach((x, pi) => {
      const p = S.pages.find((q) => q.flowOf === f.id && q.part === pi);
      if (p) p.anns = x.item.anns;
    });
  }
  S.cur = Math.max(0, S.pages.findIndex((p) => (newCur ? p.flowOf === newCur.fid && p.part === newCur.part : p.key === curKey)));
  joinFlows();
  S.selAnn = null;
  await renderAll();
  if (stack) scrollToPart(flowOf(curItem()), curItem().part);
  scheduleSave();
  setSaved('');
  say('編集モードにしました。ダブルクリックで直す・左の ⋮⋮ をドラッグで並べ替え');
}

async function revertFlow(id) {
  const f = S.flows[id];
  if (!f) return;
  if (flowEd) await closeFlowEditor(false);
  commit();
  if (S.tool === 'block') setTool('select');
  const at = S.pages.findIndex((p) => p.flowOf === id);
  S.pages = S.pages.filter((p) => p.flowOf !== id);
  S.pages.splice(at, 0, ...structuredClone(f.src));
  delete S.flows[id];
  S.selBlock = null;
  S.cur = Math.max(0, Math.min(at, S.pages.length - 1));
  closeMarkPop();
  await renderAll();
  scheduleSave();
  say('編集モードをやめて、元のページに戻しました（⌘Z / Ctrl+Z で編集モードに戻せます）');
}

async function deleteFlowPage(i) {
  const item = S.pages[i];
  const f = flowOf(item);
  if (flowEd) await closeFlowEditor(true);
  commit();
  const ids = new Set((flowLayout(f)[item.part] || []).map((fr) => fr.b.id));
  const tids = new Set(textUnits(f).filter((u) => ids.has(u.blk.id)).map((u) => u.t.id));
  removeBlocks(f, ids, true);
  f.marks = (f.marks || []).filter((m) => !tids.has(m.bid));
  if (!f.blocks.length && S.pages.some((p) => p.flowOf !== f.id)) {
    S.pages = S.pages.filter((p) => p.flowOf !== f.id);
    delete S.flows[f.id];
    S.cur = Math.max(0, Math.min(i, S.pages.length - 1));
  } else syncFlowPages(f.id);
  await renderAll();
  scheduleSave();
  say(`${i + 1}ページ目のブロックを削除（⌘Z / Ctrl+Z で元に戻せます）`);
}

// 編集モードのページの後ろに、白紙のページを足す（ほかのページのブロックを、そのまま動かして入れられる）
async function addFlowPage(item) {
  const f = flowOf(item);
  if (flowEd) await closeFlowEditor(true);
  if (!f.blocks.length) f.blocks = [newHolder(f)];
  const pages = pageLists(f), parts = flowLayout(f);
  const last = parts[item.part][parts[item.part].length - 1].b;
  const i = pages.findIndex((p) => p.bs.includes(last));
  // 前のページからあふれている分は、白紙のページの次のページへ
  const rest = pages[i].bs.splice(pages[i].bs.indexOf(last) + 1);
  if (rest.length) {
    rest[0].hardBreak = false;
    if (pages[i + 1]) pages[i + 1].bs.unshift(...rest);
    else pages.push({ lead: 0, bs: rest });
  }
  const b = newHolder(f);
  pages.splice(i + 1, 0, { lead: 0, bs: [b] });
  setPageLists(f, pages);
  const part = partOf(flowLayout(f), b);
  const size = { w: f.W, h: f.H };
  for (const p of S.pages) if (p.flowOf === f.id && p.part >= part) p.part++;
  const at = S.pages.findIndex((p) => p.flowOf === f.id && p.part === part - 1) + 1;
  S.pages.splice(at, 0, { key: `${f.id}-p${uid++}`, flowOf: f.id, part, blank: size, rot: 0, anns: [] });
  // 元のページに戻したときも、足した白紙は残す
  f.src.splice(Math.min(part, f.src.length), 0, { key: `blank-${uid++}`, blank: size, rot: 0, anns: [] });
  syncFlowPages(f.id);
  S.cur = at;
  S.selBlock = null;
  selRange = null;
  await renderAll();
  if (stack) scrollToPart(f, part, true);
  scheduleSave();
  say('白紙のページを追加しました。ほかのページのブロックを、ドラッグで入れられます');
}

/* ----- ブロックの操作 ----- */
const selectedBlock = () => {
  const f = flowOf(curItem());
  return f && S.selBlock ? f.blocks.find((b) => b.id === S.selBlock) : null;
};
// 選んでいる文字（ふつうの段落はそのブロック、表などの帯はその中で最後に押した文字）
let selText = null;
const selectedUnit = () => {
  const b = selectedBlock();
  if (!b || b.type === 'img') return null;
  if (b.type === 'text') return b;
  return b.texts.find((t) => t.id === selText) || b.texts[0] || null;
};
// 見出しの大きさは、その文書の本文の大きさをもとに決める
const LEVELS = { h1: ['大見出し', 1.75], h2: ['中見出し', 1.4], h3: ['小見出し', 1.15], p: ['本文', 1] };
function bodySize(f) {
  // 文字数で重みをつけた中央値（表のマスのような短い文字がたくさんあっても、長い本文の大きさを選ぶ）
  const xs = textUnits(f).map((u) => u.t).filter((t) => !t.level || t.level === 'p')
    .map((t) => [t.size, Math.max(1, t.text.replace(/\s/g, '').length)]).sort((a, b) => a[0] - b[0]);
  if (!xs.length) return 10.5;
  const half = xs.reduce((n, x) => n + x[1], 0) / 2;
  let acc = 0;
  for (const [size, n] of xs) if ((acc += n) >= half) return size;
  return xs[xs.length - 1][0];
}
function levelOf(f, t) {
  if (t.level) return t.level;
  const r = t.size / bodySize(f);
  return r > 1.55 ? 'h1' : r > 1.25 ? 'h2' : r > 1.07 || (t.bold && r > 0.99) ? 'h3' : 'p';
}
// 文字の書式を変える（表などの帯の中の文字も、変えた文字だけ描き直す）
async function setTextStyle(patch) {
  const f = flowOf(curItem());
  const t = selectedUnit();
  if (!f || !t) return;
  commit();
  if (t.n0 != null && t.h0 == null) t.h0 = t.n0 * t.size * t.lh;
  if (patch.level) {
    const body = bodySize(f);
    const [, r] = LEVELS[patch.level];
    t.level = patch.level;
    t.size = Math.round(body * r * 2) / 2;
    t.bold = patch.level !== 'p';
    t.lh = patch.level === 'p' ? Math.max(1.5, Math.min(1.9, t.lh)) : Math.min(t.lh, 1.45);
  }
  for (const k of ['bold', 'align', 'lh', 'font', 'underline']) if (k in patch) t[k] = patch[k];
  if ('list' in patch) {
    t.text = toggleList(t.text, patch.list);
    f.marks = (f.marks || []).filter((m) => m.bid !== t.id);
  }
  if ('size' in patch) t.size = patch.size;
  if ('color' in patch) t.color = patch.color;
  if ('indent' in patch) {
    // 左の余白：元の位置からずらした量。右の端はそのままで、幅を詰める
    if (t.x0 == null) { t.x0 = t.x; t.w0 = t.w; }
    const lim = indentRange(f, t);
    t.indent = Math.max(lim[0], Math.min(lim[1], patch.indent));
    t.x = t.x0 + t.indent;
    t.w = t.w0 - t.indent;
  }
  if (t.orig != null) t.restyled = true;
  await refreshFlow(f);
}

// 左の余白をずらせる範囲（pt）。表のマスの中では元の位置より左へは出さない
function indentRange(f, t) {
  const x0 = t.x0 ?? t.x, w0 = t.w0 ?? t.w;
  const blk = findText(f, t.id)?.blk;
  const inCell = blk && blk.type === 'band' && !blk.plain;
  const min = inCell ? 0 : Math.min(0, (f.left ?? 56) - x0);
  return [min, Math.max(0, w0 - t.size * 4)];
}
function newTextBlock(f, ref) {
  const units = textUnits(f).map((u) => u.t).filter((t) => !t.bold);
  const t = ref?.type === 'text' ? ref : [...f.blocks].reverse().find((b) => b.type === 'text') || units[units.length - 1];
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
  // 白紙のページでは、そのページの空の段落に書く
  if (ref && isHolder(ref)) { await openFlowEditor(ref.id); return; }
  const b = newTextBlock(f, ref);
  const before = histState();
  f.blocks.splice(i + 1, 0, b);
  syncFlowPages(f.id);
  // 何も書かずに閉じたら、足したブロックは消える（そのときは記録も残さない）
  await openFlowEditor(b.id, { before, isNew: true });
}

// 選んでいるブロックの並び（Shift+クリックや「見出しの下までまとめて選ぶ」で、続けて複数選べる）
let selRange = null; // [起点のid, 終点のid]
function selectedIds(f) {
  if (!f || !S.selBlock) return [];
  if (selRange) {
    const a = f.blocks.findIndex((b) => b.id === selRange[0]), z = f.blocks.findIndex((b) => b.id === selRange[1]);
    const ids = a >= 0 && z >= 0 ? f.blocks.slice(Math.min(a, z), Math.max(a, z) + 1).map((b) => b.id) : [];
    if (ids.includes(S.selBlock)) return ids;
    selRange = null;
  }
  return [S.selBlock];
}
// 操作の対象：選んでいる並びにそのブロックが含まれていれば並びごと、そうでなければそのブロックだけ
const groupOf = (f, id) => { const ids = selectedIds(f); return ids.includes(id) ? ids : [id]; };
// 見出しの強さ（1が大見出し）。見出しでなければ Infinity
const RANK = { h1: 1, h2: 2, h3: 3 };
function blockRank(f, b) {
  const t = b.type === 'text' ? b : b.type === 'band' && b.texts.length === 1 ? b.texts[0] : null;
  return t ? RANK[levelOf(f, t)] ?? Infinity : Infinity;
}
// 見出しから、次の同じか上の強さの見出しの手前まで
function selectSection(id) {
  const f = flowOf(curItem());
  const i = f?.blocks.findIndex((b) => b.id === id);
  if (i == null || i < 0) return;
  const r = blockRank(f, f.blocks[i]);
  let j = i;
  while (j + 1 < f.blocks.length && blockRank(f, f.blocks[j + 1]) > r) j++;
  S.selBlock = id;
  selRange = j > i ? [id, f.blocks[j].id] : null;
  drawFlowLayer();
  say(j > i ? `見出しから下の ${j - i + 1} 個のブロックを選びました。まとめて複製・コピー・移動・削除できます` : 'この見出しの下には、まとめるブロックがありません');
}

async function deleteBlock(id) {
  const f = flowOf(curItem());
  if (!f) return;
  const ids = new Set(groupOf(f, id));
  commit();
  const tids = new Set(textUnits(f).filter((u) => ids.has(u.blk.id)).map((u) => u.t.id));
  removeBlocks(f, ids);
  f.marks = (f.marks || []).filter((m) => !tids.has(m.bid));
  if (ids.has(S.selBlock)) { S.selBlock = null; selRange = null; }
  closeMarkPop();
  await refreshFlow(f);
}

const cloneBlock = (b) => {
  const copy = { ...structuredClone(b), id: `b${uid++}`, breakBefore: false, lead: 0 };
  if (copy.texts) for (const t of copy.texts) t.id = `t${uid++}`;
  return copy;
};
// 複製・貼り付けしたブロックを、i 番目のブロックの後ろ（同じページ）に入れる
function insertCopies(f, i, copies) {
  copies[0].hardBreak = false;
  f.blocks.splice(i + 1, 0, ...copies);
  setPageLists(f, pageLists(f));
}
// 複製したブロックを、選んだ状態にして見えるところまで動かす
async function selectInserted(f, copies) {
  S.selBlock = copies[0].id;
  selRange = copies.length > 1 ? [copies[0].id, copies[copies.length - 1].id] : null;
  const part = partOf(flowLayout(f), copies[0]);
  syncFlowPages(f.id);
  const pi = S.pages.findIndex((p) => p.flowOf === f.id && p.part === part);
  if (pi >= 0) S.cur = pi;
  await refreshFlow(f);
  flowLayer.querySelector('.fblock.sel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
async function duplicateBlock(id) {
  const f = flowOf(curItem());
  if (!f || !f.blocks.some((b) => b.id === id)) return;
  const ids = groupOf(f, id);
  commit();
  const src = f.blocks.filter((b) => ids.includes(b.id));
  const copies = src.map(cloneBlock);
  insertCopies(f, f.blocks.indexOf(src[src.length - 1]), copies);
  await selectInserted(f, copies);
}

// 並びと区切りの控え。戻り値を呼ぶと、その時の並びに戻る
function keepOrder(f) {
  const bs = f.blocks, at = bs.map((b) => [b.breakBefore, b.lead, b.hardBreak]);
  return () => { f.blocks = bs; bs.forEach((b, i) => { [b.breakBefore, b.lead, b.hardBreak] = at[i]; }); };
}
const orderSig = (f) => JSON.stringify(f.blocks.map((b) => [b.id, !!b.breakBefore, !!b.hardBreak]));
// ids のブロックを、at の場所へ入れ替える（at は putIn と同じ）
function placeBlocks(f, ids, at) {
  const parts = flowLayout(f);
  const moving = f.blocks.filter((b) => ids.has(b.id));
  const pages = takeOut(f, ids);
  moving[0].hardBreak = false;
  keepPages(f, pages, parts);
  putIn(pages, moving, at);
  setPageLists(f, pages);
  return pages;
}
// ブロック（まとめて選んでいるときは、その並びごと）を、at の場所へ動かす。show は、動かした先が見えるようにスクロールするとき
async function moveBlocks(id, at, show = false) {
  const f = flowOf(curItem());
  const ids = new Set(f ? groupOf(f, id) : []);
  const head = f?.blocks.find((b) => ids.has(b.id));
  if (!head || !at || ids.has((at.before || at.after)?.id)) { drawFlowLayer(); return; }
  const before = histState(), sig = orderSig(f), old = flowLayout(f);
  const from = partOf(old, head);
  const pages = placeBlocks(f, ids, at);
  if (orderSig(f) === sig) { drawFlowLayer(); return; }
  hist.undo.push(before);
  if (hist.undo.length > 100) hist.undo.shift();
  hist.redo = [];
  updateHistButtons();
  const gone = dropParts(f, old, pages, ids);
  const goal = at.page - gone.filter((g) => g < at.page).length;
  // 前のページに残りがあって、そちらへ上がってしまうときは、改ページで止める
  if (partOf(flowLayout(f), head) < goal) head.hardBreak = true;
  S.selBlock = id;
  syncFlowPages(f.id);
  const parts = flowLayout(f), now = partOf(parts, head);
  const pageAt = (part) => S.pages.findIndex((p) => p.flowOf === f.id && p.part === part);
  if (pageAt(now) >= 0) S.cur = pageAt(now);
  await refreshFlow(f);
  if (show || now !== goal) flowLayer.querySelector(`.fblock[data-id="${head.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  if (at.page === from) return;
  const to = `${pageAt(now) + 1}ページ目`;
  const sent = (old[at.page] || []).some((fr) => starts(fr) && !ids.has(fr.b.id) && partOf(parts, fr.b) > goal);
  if (now > goal) say(`${pageAt(goal) + 1}ページ目にはもう入りきらないので、${to}の頭に置きました`);
  else if (sent) say(`${to}へ移しました。入りきらない分は、次のページへ送りました`);
  else if (parts[now].tight > (old[at.page]?.tight || 0) + 0.1) say(`${to}へ移しました。ページに収まるように、間隔を少し詰めています`);
  else say(`${to}へ移しました（⌘Z / Ctrl+Z で戻せます）`);
}
// 1つ前・1つ後ろへ。ページの端まで来たら、となりのページの端へ移る
async function moveBlockBy(id, d) {
  const f = flowOf(curItem());
  if (!f) return;
  const ids = new Set(groupOf(f, id));
  const parts = flowLayout(f);
  const mine = f.blocks.filter((b) => ids.has(b.id));
  if (!mine.length) return;
  if (d < 0) {
    const part = partOf(parts, mine[0]);
    const prev = parts[part][parts[part].findIndex((fr) => fr.b === mine[0]) - 1]?.b;
    if (prev) { await moveBlocks(id, { page: partOf(parts, prev), before: prev }, true); return; }
    if (!part) return;
    const last = parts[part - 1][parts[part - 1].length - 1].b;
    const at = { page: part - 1, after: last };
    // 前のページの最後に入りきらないときは、最後のブロックと入れ替える
    const back = keepOrder(f);
    placeBlocks(f, ids, at);
    const fits = partOf(flowLayout(f), mine[0]) < part;
    back();
    await moveBlocks(id, fits ? at : { page: partOf(parts, last), before: last }, true);
    return;
  }
  const tail = mine[mine.length - 1];
  const part = lastPartOf(parts, tail);
  const next = parts[part][parts[part].findIndex((fr) => fr.b === tail) + 1]?.b;
  if (next) await moveBlocks(id, { page: lastPartOf(parts, next), after: next }, true);
  else if (parts[part + 1]) await moveBlocks(id, { page: part + 1, before: parts[part + 1][0].b }, true);
}

function applyBlockProp(prop, value) {
  const f = flowOf(curItem());
  const t = selectedUnit();
  if (!f || !t || (prop !== 'color' && prop !== 'size')) return;
  setTextStyle({ [prop]: value });
}

// 一覧にない大きさ（元のPDFの文字など）は、選択肢を足して見せる
function showSize(size) {
  const sel = $('sizeSelect');
  const v = String(size);
  if (![...sel.options].some((o) => o.value === v)) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = `${v}pt`;
    sel.append(o);
  }
  sel.value = v;
}

function syncBlockProps() {
  const b = selectedBlock();
  const u = selectedUnit();
  const color = u?.color || S.color;
  document.querySelectorAll('.swatch').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.color === color)));
  $('colorPick').value = /^#[0-9a-f]{6}$/i.test(color) ? color : '#000000';
  if (u) showSize(u.size);
  $('deleteAnnBtn').disabled = !b;
  document.body.dataset.ctx = b ? (u ? 'text' : 'image') : 'block';
}

// ブロックを前・次のページへ移す（後ろのページならいちばん上、前のページならいちばん下へ）。最後のページの次は、新しいページを作る
async function moveToPage(id, dir, toPart) {
  const f = flowOf(curItem());
  const ids = new Set(f ? groupOf(f, id) : []);
  const head = f?.blocks.find((x) => ids.has(x.id));
  if (!head) return;
  const parts = flowLayout(f);
  const from = partOf(parts, head);
  const to = toPart ?? from + dir;
  if (to < 0) { say('いちばん前のページです'); return; }
  if (to === from) { drawFlowLayer(); return; }
  const rest = (parts[to] || []).filter((fr) => !ids.has(fr.b.id));
  if (!rest.length) {
    if (parts[from].every((fr) => ids.has(fr.b.id))) { say('いちばん後ろのページです'); drawFlowLayer(); return; }
    await moveBlocks(id, { page: to }, true);
    return;
  }
  const last = rest[rest.length - 1].b;
  // 次のページへ続いている表の後ろには入れられないので、その前に入れる
  const open = lastPartOf(parts, last) > to;
  if (to < from) await moveBlocks(id, open ? { page: partOf(parts, last), before: last } : { page: to, after: last }, true);
  else {
    const first = rest.find(starts)?.b;
    await moveBlocks(id, first ? { page: to, before: first } : { page: lastPartOf(parts, last), after: last }, true);
  }
}

// ブロックのコピー・貼り付け（別のページや、別の編集モードの文書へも）
let blockClip = null;
function copyBlock(b) {
  const f = flowOf(curItem());
  const ids = groupOf(f, b.id);
  blockClip = f.blocks.filter((x) => ids.includes(x.id)).map((x) => structuredClone(x));
  say(`${blockClip.length > 1 ? `${blockClip.length}個のブロック` : 'ブロック'}をコピーしました。貼り付けたい所のブロックを選んで ⌘V / Ctrl+V`);
}
async function pasteBlock() {
  const f = flowOf(curItem());
  if (!f || !blockClip?.length) return;
  commit();
  const copies = blockClip.map(cloneBlock);
  const ids = selectedIds(f);
  let at;
  if (ids.length) at = f.blocks.findIndex((b) => b.id === ids[ids.length - 1]) + 1;
  else {
    const frs = flowLayout(f)[curItem().part] || [];
    const last = frs[frs.length - 1];
    at = last ? f.blocks.indexOf(last.b) + 1 : f.blocks.length;
  }
  insertCopies(f, at - 1, copies);
  await selectInserted(f, copies);
  say('貼り付けました');
}

// ブロックの上との間隔。ページのいちばん上のブロックでは、そのページの頭の余白
const gapKey = (f, b) => (flowLayout(f).some((p) => p[0]?.b === b && starts(p[0])) ? 'lead' : 'gap');
async function setGap(id, d) {
  const f = flowOf(curItem());
  const b = f?.blocks.find((x) => x.id === id);
  if (!b) return;
  const key = gapKey(f, b);
  const next = Math.max(0, Math.round(((b[key] || 0) + d) * 2) / 2);
  if (next === (b[key] || 0)) return say(key === 'lead' ? 'ページのいちばん上です' : '上との間隔はもう0です');
  commit();
  b[key] = next;
  S.selBlock = id;
  await refreshFlow(f);
  say(`上との間隔：${Math.round(next)}pt`);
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


/* ----- 表（帯の下地の罫線から、行・列・マスを読み取る） ----- */
const gridCache = new Map(); // 下地の画像 id -> 行とマス（pt）。null は表ではない
const gridWait = new Set();
function gridOf(b) {
  if (b.type !== 'band' || !b.texts) return null;
  const key = `${b.bg}:${b.w}`;
  if (gridCache.has(key)) return gridCache.get(key);
  if (!gridWait.has(key)) {
    gridWait.add(key);
    readGrid(b).then((g) => { gridCache.set(key, g); gridWait.delete(key); if (g) drawFlowLayer(); }, () => { gridCache.set(key, null); gridWait.delete(key); });
  }
  return null;
}
async function bandPixels(id) {
  const img = await assetImg(id);
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  return { img, c, data: ctx.getImageData(0, 0, c.width, c.height).data, PW: c.width, PH: c.height };
}
async function readGrid(b) {
  const { data, PW, PH } = await bandPixels(b.bg);
  const s = PW / b.w;
  const dk = (x, y) => { const i = (y * PW + x) * 4; return data[i] + data[i + 1] + data[i + 2] < 680; };
  const minRun = Math.max(30 * s, PW * 0.12);
  // 横の罫線：暗い点が長く続く行
  const hl = [];
  for (let y = 0; y < PH; y++) {
    let best = [0, -1], st = -1;
    for (let x = 0; x <= PW; x++) {
      if (x < PW && dk(x, y)) { if (st < 0) st = x; } else if (st >= 0) { if (x - st > best[1] - best[0]) best = [st, x]; st = -1; }
    }
    if (best[1] - best[0] < minRun) continue;
    const last = hl[hl.length - 1];
    if (last && last.y1 === y - 1) { last.y1 = y; last.xa = Math.min(last.xa, best[0]); last.xb = Math.max(last.xb, best[1]); }
    else hl.push({ y0: y, y1: y, xa: best[0], xb: best[1] });
  }
  if (hl.length < 2) return null;
  const rows = [];
  for (let i = 0; i + 1 < hl.length; i++) {
    const A = hl[i], B = hl[i + 1];
    const ya = A.y1 + 1, yb = B.y0 - 1, h = yb - ya + 1;
    if (h < 6 * s) continue;
    const xa = Math.max(A.xa, B.xa), xb = Math.min(A.xb, B.xb);
    if (xb - xa < minRun) continue;
    // 縦の罫線：マスの高さのほとんどが暗い列
    const vl = [];
    for (let x = Math.max(0, xa - 1); x <= Math.min(PW - 1, xb); x++) {
      let n = 0;
      for (let y = ya; y <= yb; y++) if (dk(x, y)) n++;
      if (n < h * 0.9) continue;
      const last = vl[vl.length - 1];
      if (last && last.x1 === x - 1) last.x1 = x; else vl.push({ x0: x, x1: x });
    }
    if (!vl.length || vl.length > 40) continue;
    // 外側の縦線がない表は、横線の端をマスの端にする
    if (vl[0].x0 > xa + 4 * s) vl.unshift({ x0: xa - 1, x1: xa - 1 });
    if (vl[vl.length - 1].x1 < xb - 4 * s) vl.push({ x0: xb, x1: xb });
    const cells = [];
    for (let j = 0; j + 1 < vl.length; j++) {
      const x0 = vl[j].x1 + 1, x1 = vl[j + 1].x0 - 1;
      if (x1 - x0 >= 8 * s) cells.push({ x0: x0 / s, x1: (x1 + 1) / s, r0: vl[j + 1].x0 / s, r1: (vl[j + 1].x1 + 1) / s });
    }
    if (!cells.length) continue;
    rows.push({ top: ya / s, bot: (yb + 1) / s, lb0: B.y0 / s, lb1: (B.y1 + 1) / s, cells });
  }
  return rows.length ? { s, rows } : null;
}
// 文字（またはマス）がある行とマス
function cellAt(g, x, y) {
  const ri = g.rows.findIndex((r) => y >= r.top - 1 && y <= r.bot + 1);
  if (ri < 0) return null;
  const ci = g.rows[ri].cells.findIndex((c) => x >= c.x0 - 1 && x <= c.x1 + 1);
  return ci < 0 ? null : { ri, ci, row: g.rows[ri], cell: g.rows[ri].cells[ci] };
}
const cellOfText = (b, t) => { const g = gridOf(b); return g && t ? cellAt(g, t.x + 1, t.y0 + textH0(t) / 2) : null; };
// 伸ばした分も入れた、画面での y（帯の中, pt）
function bandShiftAt(L, y) { let d = 0; for (const c of L.cuts) if (c.y < y - 0.01) d += c.d; return d; }
// まだ文字の場所がない、空のマス
function emptyCells(b) {
  const g = gridOf(b);
  if (!g) return [];
  const out = [];
  g.rows.forEach((row, ri) => row.cells.forEach((cell, ci) => {
    const has = b.texts.some((t) => { const cy = t.y0 + textH0(t) / 2; return cy >= row.top - 1 && cy <= row.bot + 1 && t.x + 1 >= cell.x0 - 1 && t.x + 1 <= cell.x1 + 1; });
    if (!has) out.push({ ri, ci, row, cell });
  }));
  return out;
}
let selCell = null; // { bid, ri, ci }：選んだ空のマス
function newCellText(b, row, cell) {
  const near = b.texts.filter((t) => { const cy = t.y0 + textH0(t) / 2; return cy >= row.top - 1 && cy <= row.bot + 1; });
  const ref = near.find((t) => !t.bold) || near[0] || b.texts.find((t) => !t.bold) || b.texts[0] || { size: 10.5, font: 'sans', color: '#1c2024', lh: 1.5 };
  const size = ref.size, lh = Math.min(ref.lh || 1.5, 1.6);
  const pad = Math.min(4, (cell.x1 - cell.x0) * 0.1);
  const y0 = Math.max(row.top + 0.5, (row.top + row.bot) / 2 - (size * lh) / 2);
  return {
    id: `t${uid++}`, text: '', orig: '', size, font: ref.font || 'sans', bold: false, color: ref.color || '#1c2024', lh, align: 'left',
    x: cell.x0 + pad, w: cell.x1 - cell.x0 - pad * 2, y0, n0: 1, boxes: [], cut: Math.min(row.bot - 0.3, y0 + size * lh),
  };
}
async function typeInCell(b, ri, ci) {
  const g = gridOf(b);
  const row = g?.rows[ri], cell = row?.cells[ci];
  if (!cell) return;
  const before = histState();
  const t = newCellText(b, row, cell);
  b.texts.push(t);
  selCell = null;
  selText = t.id;
  await openFlowEditor(t.id, { before, isNew: true });
}
// 画像を縦（行）・横（列）につなぎ直す。segs は [元の画像, 始まり px, 終わり px, 描く長さ px]
async function stitch(id, segs, vertical) {
  const { img } = await bandPixels(id);
  const total = segs.reduce((n, sg) => n + sg[3], 0);
  const c = document.createElement('canvas');
  c.width = vertical ? img.width : total;
  c.height = vertical ? total : img.height;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = !vertical;
  let at = 0;
  for (const [src, a, z, len] of segs) {
    if (z - a > 0 && len > 0) {
      if (vertical) ctx.drawImage(src, 0, a, src.width, z - a, 0, at, src.width, len);
      else ctx.drawImage(src, a, 0, z - a, src.height, at, 0, len, src.height);
    }
    at += len;
  }
  let url = c.toDataURL('image/png');
  if (url.length > 1.5e6) url = c.toDataURL('image/jpeg', 0.9);
  const nid = `img${uid++}`;
  S.assets[nid] = url;
  return nid;
}
async function tableOp(op, bid, ri, ci) {
  const f = flowOf(curItem());
  const b = f?.blocks.find((x) => x.id === bid);
  const g = b && gridOf(b);
  const row = g?.rows[ri], cell = row?.cells[ci];
  if (!cell) return;
  if (flowEd) await closeFlowEditor(true);
  const s = g.s;
  const bgImg = await assetImg(b.bg), srcImg = await assetImg(b.src);
  const PW = bgImg.width, PH = bgImg.height;
  const px = (v) => Math.round(v * s);
  const shiftY = (t, dy) => { t.y0 += dy; if (t.cut != null) t.cut += dy; t.boxes = (t.boxes || []).map((q) => ({ ...q, y: q.y + dy })); };
  const shiftX = (t, dx) => { t.x += dx; t.boxes = (t.boxes || []).map((q) => ({ ...q, x: q.x + dx })); };
  const cyOf = (t) => t.y0 + textH0(t) / 2;
  if ((op === 'delRow' && g.rows.length === 1) || (op === 'delCol' && row.cells.length === 1)) return deleteBlock(b.id);
  commit();
  let msg = '';
  if (op === 'rowAbove' || op === 'rowBelow' || op === 'delRow') {
    const r0 = px(row.top), r1 = px(row.lb1); // マスの中と、その下の罫線
    if (op === 'delRow') {
      const gone = new Set(b.texts.filter((t) => cyOf(t) >= row.top - 0.5 && cyOf(t) < row.lb1).map((t) => t.id));
      b.texts = b.texts.filter((t) => !gone.has(t.id));
      f.marks = (f.marks || []).filter((m) => !gone.has(m.bid));
      const dy = -(r1 - r0) / s;
      for (const t of b.texts) if (cyOf(t) >= row.lb1) shiftY(t, dy);
      b.bg = await stitch(b.bg, [[bgImg, 0, r0, r0], [bgImg, r1, PH, PH - r1]], true);
      b.src = await stitch(b.src, [[srcImg, 0, r0, r0], [srcImg, r1, PH, PH - r1]], true);
      b.h += dy;
      msg = '行を削除しました';
    } else {
      const at = op === 'rowBelow' ? r1 : r0;
      const dy = (r1 - r0) / s;
      for (const t of b.texts) if (cyOf(t) >= at / s) shiftY(t, dy);
      b.bg = await stitch(b.bg, [[bgImg, 0, at, at], [bgImg, r0, r1, r1 - r0], [bgImg, at, PH, PH - at]], true);
      b.src = await stitch(b.src, [[srcImg, 0, at, at], [bgImg, r0, r1, r1 - r0], [srcImg, at, PH, PH - at]], true);
      b.h += dy;
      msg = op === 'rowBelow' ? '下に行を足しました' : '上に行を足しました';
    }
  } else {
    const c0 = px(cell.x0), c1 = px(cell.x1), l0 = px(cell.r0), l1 = px(cell.r1); // マスの中・右の罫線
    const inCol = (t) => t.x + 1 >= cell.x0 - 1 && t.x + 1 < cell.r0;
    if (op === 'delCol') {
      const gone = new Set(b.texts.filter(inCol).map((t) => t.id));
      b.texts = b.texts.filter((t) => !gone.has(t.id));
      f.marks = (f.marks || []).filter((m) => !gone.has(m.bid));
      const dx = -(l1 - c0) / s;
      for (const t of b.texts) if (t.x >= cell.r1 - 1) shiftX(t, dx);
      b.bg = await stitch(b.bg, [[bgImg, 0, c0, c0], [bgImg, l1, PW, PW - l1]], false);
      b.src = await stitch(b.src, [[srcImg, 0, c0, c0], [srcImg, l1, PW, PW - l1]], false);
      // 表の幅が狭くなった分、真ん中に寄せ直す
      const shrink = (l1 - c0);
      const half = Math.round(shrink / 2);
      b.bg = await stitch(b.bg, [[await assetImg(b.bg), 0, 1, half], [await assetImg(b.bg), 0, PW - shrink, PW - shrink], [await assetImg(b.bg), PW - shrink - 1, PW - shrink, shrink - half]], false);
      b.src = await stitch(b.src, [[await assetImg(b.src), 0, 1, half], [await assetImg(b.src), 0, PW - shrink, PW - shrink], [await assetImg(b.src), PW - shrink - 1, PW - shrink, shrink - half]], false);
      for (const t of b.texts) shiftX(t, half / s);
      msg = '列を削除しました';
    } else {
      // 列を足すときは、表の幅はそのままで、選んだ列を半分ずつに分ける
      const wI = c1 - c0, lw = l1 - l0;
      const h1 = Math.max(4, Math.floor((wI - lw) / 2)), h2 = Math.max(4, wI - lw - h1);
      const right = op === 'colRight';
      const keepW = right ? h1 : h2;
      const segs = (img) => right
        ? [[img, 0, c0, c0], [img, c0, c1, h1], [img, l0, l1, lw], [bgImg, c0, c1, h2], [img, l0, PW, PW - l0]]
        : [[img, 0, c0, c0], [bgImg, c0, c1, h1], [img, l0, l1, lw], [img, c0, c1, h2], [img, l0, PW, PW - l0]];
      for (const t of b.texts) {
        if (!inCol(t)) continue;
        const k = keepW / wI;
        const base = right ? c0 / s : (c0 + h1 + lw) / s;
        t.x = base + (t.x - cell.x0) * k;
        t.w = Math.max(8, t.w * k);
        t.boxes = [];
        t.restyled = true;
      }
      b.bg = await stitch(b.bg, segs(bgImg), false);
      b.src = await stitch(b.src, segs(srcImg), false);
      msg = right ? '右に列を足しました' : '左に列を足しました';
    }
  }
  b.plain = false;
  tblOpen = null;
  S.selBlock = b.id;
  await refreshFlow(f);
  say(`${msg}（⌘Z で元に戻せます）`);
}
let tblOpen = null;
function tablePop(b, c) {
  const pop = document.createElement('div');
  pop.className = 'fpop';
  pop.addEventListener('pointerdown', (e) => e.stopPropagation());
  const row = (label, ...items) => {
    const r = document.createElement('div');
    r.className = 'fpop-row';
    const l = document.createElement('span');
    l.textContent = label;
    r.append(l, ...items);
    pop.append(r);
  };
  const chip = (text, op) => {
    const x = document.createElement('button');
    x.type = 'button';
    x.className = op.startsWith('del') ? 'chip danger' : 'chip';
    x.textContent = text;
    x.addEventListener('click', (e) => { e.stopPropagation(); tableOp(op, b.id, c.ri, c.ci); });
    return x;
  };
  row('行', chip('上に追加', 'rowAbove'), chip('下に追加', 'rowBelow'), chip('削除', 'delRow'));
  row('列', chip('左に追加', 'colLeft'), chip('右に追加', 'colRight'), chip('削除', 'delCol'));
  const n = document.createElement('p');
  n.className = 'fpop-note';
  n.textContent = '空のマスはダブルクリックで入力できます';
  pop.append(n);
  return pop;
}

/* ----- ページの上に重ねる画像・署名・はんこ（本文の流れとは別に、好きな位置へ） ----- */
function insertFloat(src, pxW, pxH, widthPt) {
  const item = curItem();
  const f = flowOf(item);
  const z = S.zoom;
  let w = Math.min(widthPt, f.W * 0.8);
  let h = (w * pxH) / pxW;
  if (h > f.H * 0.8) { h = f.H * 0.8; w = (h * pxW) / pxH; }
  // いま見えている所の真ん中あたりに置く
  const area = $('pageWrap').parentElement;
  const wr = $('pageWrap').getBoundingClientRect(), ar = area.getBoundingClientRect();
  const cy = (ar.top + ar.height / 2 - wr.top - offY(f, item.part)) / z;
  const n = item.anns.filter((x) => x.type === 'image').length % 5;
  const u = w / f.W, v = h / f.H;
  const a = {
    id: `a${uid++}`, type: 'image', src,
    x: Math.max(0, Math.min(1 - u, 0.5 - u / 2 + (n * 12) / f.W)),
    y: Math.max(0, Math.min(1 - v, cy / f.H - v / 2 + (n * 12) / f.H)), w: u, h: v,
  };
  commit();
  item.anns.push(a);
  S.selAnn = a.id;
  S.selBlock = null;
  selRange = null;
  drawFlowLayer();
  refreshFlowThumbs(f.id);
  scheduleSave();
  say('ページの上に重ねました。ドラッグで好きな位置へ、右下の丸で大きさを変えられます');
}
function drawFloats(f, part, oy) {
  const item = partItem(f, part);
  if (!item.anns?.length) return;
  const z = S.zoom, W = f.W * z, H = f.H * z;
  // 文字や線などの書き込みは、編集モード中は見えるだけ（「選択」で動かせる）
  const others = item.anns.filter((a) => a.type !== 'image');
  if (others.length) {
    const svg = el('svg', { class: 'fanns', viewBox: `0 0 ${W} ${H}`, width: W, height: H });
    svg.style.top = `${oy}px`;
    for (const a of others) svg.append(annNode(a, W, H, z));
    flowLayer.append(svg);
  }
  for (const a of item.anns) {
    if (a.type !== 'image') continue;
    const d = document.createElement('div');
    d.className = S.selAnn === a.id ? 'ffloat sel' : 'ffloat';
    d.dataset.ann = a.id;
    Object.assign(d.style, { left: `${a.x * W}px`, top: `${oy + a.y * H}px`, width: `${a.w * W}px`, height: `${a.h * H}px` });
    const img = new Image();
    img.src = a.src;
    img.alt = '';
    img.draggable = false;
    d.append(img);
    if (S.selAnn === a.id) {
      const bar = document.createElement('div');
      bar.className = 'fbar';
      bar.append(
        blockBtn('copy', '複製', () => dupFloat(f, item, a)),
        blockBtn('blocks', '本文の流れに入れる（ブロックにする）', () => floatToBlock(f, item, a)),
        blockBtn('trash', '削除（Delete）', () => removeFloat(f, item, a)),
      );
      if (oy + a.y * H < 44) bar.classList.add('below');
      const h = document.createElement('span');
      h.className = 'fresize';
      h.dataset.tip = 'ドラッグで大きさを変える';
      d.append(bar, h);
    } else d.dataset.tip = 'ドラッグで好きな位置へ';
    d.addEventListener('pointerdown', (e) => floatDown(e, f, part, item, a));
    flowLayer.append(d);
  }
}
function floatDown(e, f, part, item, a) {
  if (e.button > 0 || e.target.closest('.fbar')) return;
  e.stopPropagation();
  e.preventDefault();
  if (flowEd) closeFlowEditor(true);
  const resize = !!e.target.closest('.fresize');
  S.selBlock = null;
  selRange = null;
  setCurPart(f, part);
  const z = S.zoom, W = f.W * z, H = f.H * z;
  const st = { x0: e.clientX, y0: e.clientY, a0: { ...a }, before: histState(), moved: false };
  if (S.selAnn !== a.id) { S.selAnn = a.id; drawFlowLayer(); }
  const move = (ev) => {
    if (!st.moved && Math.hypot(ev.clientX - st.x0, ev.clientY - st.y0) < 3) return;
    st.moved = true;
    const du = (ev.clientX - st.x0) / W, dv = (ev.clientY - st.y0) / H;
    if (resize) {
      a.w = Math.max(16 / f.W, st.a0.w + du);
      a.h = (a.w * st.a0.h) / st.a0.w;
    } else { a.x = st.a0.x + du; a.y = st.a0.y + dv; }
    const node = flowLayer.querySelector(`.ffloat[data-ann="${a.id}"]`);
    if (node) Object.assign(node.style, { left: `${a.x * W}px`, top: `${offY(f, part) + a.y * H}px`, width: `${a.w * W}px`, height: `${a.h * H}px` });
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    if (st.moved) {
      hist.undo.push(st.before);
      hist.redo = [];
      updateHistButtons();
      // 縦につないだ別のページの上で離したら、そのページへ移す
      if (!resize && stack) {
        const cy = offY(f, part) + (a.y + a.h / 2) * H;
        let np = part;
        stack.tops.forEach((t, i) => { if (cy >= t - STACK_GAP / 2) np = i; });
        const to = partItem(f, np);
        if (np !== part && to.anns) {
          item.anns = item.anns.filter((x) => x !== a);
          a.y = (cy - stack.tops[np]) / H - a.h / 2;
          to.anns.push(a);
          setCurPart(f, np);
        }
      }
      a.x = Math.max(-a.w / 2, Math.min(1 - a.w / 2, a.x));
      a.y = Math.max(-a.h / 2, Math.min(1 - a.h / 2, a.y));
      refreshFlowThumbs(f.id);
      scheduleSave();
    }
    drawFlowLayer();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}
function dupFloat(f, item, a) {
  commit();
  const c = { ...structuredClone(a), id: `a${uid++}`, x: Math.min(1 - a.w, a.x + 12 / f.W), y: Math.min(1 - a.h, a.y + 12 / f.H) };
  item.anns.push(c);
  S.selAnn = c.id;
  drawFlowLayer();
  refreshFlowThumbs(f.id);
  scheduleSave();
}
function removeFloat(f, item, a) {
  commit();
  item.anns = item.anns.filter((x) => x !== a);
  S.selAnn = null;
  drawFlowLayer();
  refreshFlowThumbs(f.id);
  scheduleSave();
}
// 重ねた画像を、本文の流れの中のブロックにする（いちばん近い段落の後ろへ）
async function floatToBlock(f, item, a) {
  commit();
  const id = `img${uid++}`;
  S.assets[id] = a.src;
  const y = (a.y + a.h) * f.H;
  const frs = flowLayout(f)[item.part] || [];
  const after = [...frs].reverse().find((fr) => fr.y < y);
  const at = { page: item.part, [after ? 'after' : 'before']: (after || frs[0])?.b };
  const w = Math.min(a.w * f.W, (f.right ?? f.W - 56) - (f.left ?? 56));
  const b = { id: `b${uid++}`, type: 'img', src: id, x: Math.max(0, a.x * f.W), w, h: (w * a.h * f.H) / (a.w * f.W), gap: 8 };
  item.anns = item.anns.filter((x) => x !== a);
  const pages = pageLists(f);
  putIn(pages, [b], at);
  setPageLists(f, pages);
  S.selAnn = null;
  S.selBlock = b.id;
  await refreshFlow(f);
  say('本文の流れに入れました（文字が増えると一緒に動きます）');
}
// 本文の中の画像ブロックを、ページの上に重ねる画像にする（同じ見た目の位置のまま）
async function blockToFloat(f, id) {
  const parts = flowLayout(f);
  const part = parts.findIndex((p) => p.some((fr) => fr.b.id === id));
  const fr = parts[part]?.find((x) => x.b.id === id);
  const item = partItem(f, part);
  if (!fr || !item.anns) return;
  commit();
  const b = fr.b;
  item.anns.push({ id: `a${uid++}`, type: 'image', src: S.assets[b.src] || b.src, x: b.x / f.W, y: fr.y / f.H, w: b.w / f.W, h: b.h / f.H });
  S.selAnn = item.anns[item.anns.length - 1].id;
  removeBlocks(f, new Set([id]));
  S.selBlock = null;
  await refreshFlow(f);
  say('本文から外して、ページの上に重ねました。ドラッグで好きな位置へ');
}

/* ----- ブロックの画面（選ぶ・ドラッグ・直す） ----- */
const flowLayer = $('flowLayer');
function blockBtn(icon, title, fn) {
  const b = iconBtn(icon, title, fn);
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  // ブラウザ標準の説明は出るまで遅く、出ないこともあるので、カーソルを合わせたらすぐ出る吹き出しにする
  b.dataset.tip = title;
  b.removeAttribute('title');
  return b;
}
// 書式・間隔・改ページの小さなパネル
let fmtOpen = null;
function formatPop(f, b, u) {
  const pop = document.createElement('div');
  pop.className = 'fpop';
  pop.addEventListener('pointerdown', (e) => e.stopPropagation());
  const row = (label, ...items) => {
    const r = document.createElement('div');
    r.className = 'fpop-row';
    const l = document.createElement('span');
    l.textContent = label;
    r.append(l, ...items);
    pop.append(r);
  };
  const chip = (text, on, fn, tip) => {
    const c = document.createElement('button');
    c.type = 'button';
    c.className = 'chip';
    c.textContent = text;
    c.setAttribute('aria-pressed', String(!!on));
    if (tip) c.dataset.tip = tip;
    c.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    return c;
  };
  if (u) {
    const al = u.align || 'left';
    row('配置', chip('左', al === 'left', () => setTextStyle({ align: 'left' })), chip('中央', al === 'center', () => setTextStyle({ align: 'center' })), chip('右', al === 'right', () => setTextStyle({ align: 'right' })));
    const lh = Math.round(u.lh * 100) / 100;
    row('行間', ...[1.2, 1.5, 1.8, 2.2].map((v) => chip(String(v), Math.abs(lh - v) < 0.06, () => setTextStyle({ lh: v }))));
    const ind = u.indent || 0, step = u.size;
    const lim = indentRange(f, u);
    const val = document.createElement('b');
    val.textContent = Math.abs(ind) < 0.5 ? 'なし' : `${ind > 0 ? '' : '−'}${Math.round(Math.abs(ind) / step * 2) / 2}字`;
    row('左の余白',
      chip('−', false, () => setTextStyle({ indent: Math.max(lim[0], ind - step) }), '1字ぶん左へ'), val,
      chip('＋', false, () => setTextStyle({ indent: Math.min(lim[1], ind + step) }), '1字ぶん右へ（字下げ）'),
      ...(Math.abs(ind) >= 0.5 ? [chip('元に戻す', false, () => setTextStyle({ indent: 0 }))] : []));
    row('書体', chip('ゴシック', u.font !== 'serif', () => setTextStyle({ font: 'sans' })), chip('明朝', u.font === 'serif', () => setTextStyle({ font: 'serif' })),
      chip('下線', u.underline, () => setTextStyle({ underline: !u.underline })));
  }
  row('上の間隔', chip('−', false, () => setGap(b.id, -4), 'せまく'), (() => { const n = document.createElement('b'); n.textContent = `${Math.round(b[gapKey(f, b)] || 0)}pt`; return n; })(), chip('＋', false, () => setGap(b.id, 4), 'ひろく'));
  row('改ページ', chip(b.hardBreak ? 'このブロックから次のページ（外す）' : 'このブロックから次のページにする', b.hardBreak, () => toggleHardBreak(b.id)));
  return pop;
}
async function toggleHardBreak(id) {
  const f = flowOf(curItem());
  const b = f?.blocks.find((x) => x.id === id);
  if (!b) return;
  commit();
  b.hardBreak = !b.hardBreak;
  await refreshFlow(f);
  // 動いた先のページを見せる
  const part = flowLayout(f).findIndex((pg) => pg.some((fr) => fr.b.id === id));
  if (stack && part >= 0) scrollToPart(f, part, true);
  say(b.hardBreak ? '改ページを入れました（このブロックから次のページ）' : '改ページを外しました');
}
const sep = () => { const i = document.createElement('i'); i.className = 'fsep'; return i; };
// 編集モードでは、文書のページを縦につなげて表示する（ページをまたいでドラッグできるように）
const STACK_GAP = 16;
let stack = null; // { fid, tops: [px], ph }
const offY = (f, part) => (stack && stack.fid === f.id ? stack.tops[part] ?? 0 : 0);
const partItem = (f, part) => S.pages.find((p) => p.flowOf === f.id && p.part === part) || { flowOf: f.id, part };
let stackGen = 0;
async function renderStack(item) {
  const f = flowOf(item);
  const gen = ++stackGen;
  const items = S.pages.filter((p) => p.flowOf === f.id).sort((a, b) => a.part - b.part);
  const z = S.zoom, dpr = window.devicePixelRatio || 1;
  const wrap = $('flowStack');
  wrap.style.gap = `${STACK_GAP}px`;
  const sheets = await Promise.all(items.map(async (it) => {
    const pg = await getPage(it, { skip: flowEd?.b.id, marks: true });
    const vp = pg.getViewport({ scale: z, rotation: 0 });
    const off = document.createElement('canvas');
    off.width = Math.floor(vp.width * dpr);
    off.height = Math.floor(vp.height * dpr);
    const ctx = off.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    await pg.render({ canvasContext: ctx, viewport: vp }).promise;
    return { off, vp };
  }));
  if (gen !== stackGen) return false;
  // 描き終わってから入れ替えて、ちらつかないようにする
  while (wrap.children.length > items.length) wrap.lastChild.remove();
  while (wrap.children.length < items.length) { const c = document.createElement('canvas'); c.className = 'fsheet'; wrap.append(c); }
  sheets.forEach(({ off, vp }, i) => {
    const c = wrap.children[i];
    c.width = off.width;
    c.height = off.height;
    c.style.width = `${vp.width}px`;
    c.style.height = `${vp.height}px`;
    c.getContext('2d').drawImage(off, 0, 0);
  });
  const ph = f.H * z;
  stack = { fid: f.id, tops: items.map((_, i) => i * (ph + STACK_GAP)), ph };
  wrap.hidden = false;
  canvas.style.display = 'none';
  overlay.style.display = 'none';
  view.W = f.W * z;
  view.H = ph;
  return true;
}
function leaveStack() {
  if (!stack && $('flowStack').hidden) return;
  stack = null;
  stackGen++;
  $('flowStack').hidden = true;
  canvas.style.display = '';
  overlay.style.display = '';
}
// スクロールに合わせて、いま見ているページの番号を変える
function syncCurFromScroll() {
  if (!stack || flowEd || fdrag) return;
  const area = $('pageWrap').parentElement;
  const wr = $('pageWrap').getBoundingClientRect(), ar = area.getBoundingClientRect();
  const mid = ar.top + ar.height / 2 - wr.top;
  let part = 0;
  stack.tops.forEach((t, i) => { if (mid >= t - STACK_GAP / 2) part = i; });
  const pi = S.pages.findIndex((p) => p.flowOf === stack.fid && p.part === part);
  if (pi < 0 || pi === S.cur) return;
  S.cur = pi;
  $('pageInput').value = String(S.cur + 1);
  $('prevBtn').disabled = S.cur === 0;
  $('nextBtn').disabled = S.cur === S.pages.length - 1;
  markCurrentThumb();
}
function scrollToPart(f, part, smooth) {
  const area = $('pageWrap').parentElement;
  const wr = $('pageWrap').getBoundingClientRect(), ar = area.getBoundingClientRect();
  area.scrollTo({ top: area.scrollTop + wr.top - ar.top + offY(f, part) - 12, behavior: smooth ? 'smooth' : 'auto' });
}

const autoConv = { busy: false, failed: null };
async function autoConvert() {
  if (autoConv.busy || autoConv.failed || S.tool !== 'block') return;
  const idx = S.pages.map((p, i) => (p.flowOf ? -1 : i)).filter((i) => i >= 0);
  if (!idx.length) return;
  autoConv.busy = true;
  try {
    await convertToFlow(idx);
  } catch (err) {
    console.error(err);
    autoConv.failed = err.message || String(err);
    setSaved('');
    drawFlowLayer();
  } finally {
    autoConv.busy = false;
  }
}
function addBtn(f, label, top, fn, empty) {
  const add = document.createElement('button');
  add.type = 'button';
  add.className = empty ? 'fadd empty' : 'fadd';
  add.innerHTML = `<svg><use href="#i-plus"/></svg><span>${label}</span>`;
  Object.assign(add.style, { left: `${(f.left ?? 56) * S.zoom}px`, top: `${top}px` });
  add.addEventListener('click', fn);
  return add;
}
function gripBtn() {
  const grip = document.createElement('button');
  grip.type = 'button';
  grip.className = 'fgrip';
  grip.dataset.tip = 'ドラッグで並べ替え（別のページへも）';
  grip.setAttribute('aria-label', 'ドラッグで並べ替え');
  grip.innerHTML = '<svg><use href="#i-grip"/></svg>';
  return grip;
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
    // 編集モードを選んだら、まだのページは全部そのまま変換する
    const card = document.createElement('div');
    card.className = 'flow-convert busy';
    if (autoConv.failed) {
      card.innerHTML = `<svg class="fc-icon"><use href="#i-blocks"/></svg><strong>ブロックに分けられませんでした</strong><p>${autoConv.failed}</p><div class="fc-actions"><button type="button" class="btn primary">もう一度</button></div>`;
      card.querySelector('button').addEventListener('click', () => { autoConv.failed = null; drawFlowLayer(); });
    } else {
      card.innerHTML = '<span class="spinner" aria-hidden="true"></span><strong>編集モードの準備をしています…</strong>';
      autoConvert();
    }
    flowLayer.append(card);
    syncBlockProps();
    return;
  }
  const parts = flowLayout(f);
  const shown = stack?.fid === f.id ? parts.map((_, i) => i) : [item.part];
  const sel = new Set(selectedIds(f));
  const firstSel = f.blocks.find((b) => sel.has(b.id));
  for (const pi of shown) {
    const oy = offY(f, pi);
    for (const fr of parts[pi] || []) {
      const b = fr.b;
      if (isHolder(b)) {
        if (flowEd?.b !== b) flowLayer.append(addBtn(f, 'クリックして文字を入力', oy + fr.y * z, () => openFlowEditor(b.id), true));
        continue;
      }
      const d = document.createElement('div');
      d.className = `fblock ${b.type}`;
      d.dataset.id = b.id;
      d.dataset.part = String(pi);
      const pad = b.type === 'text' ? 3 : 0;
      // 帯はページの幅いっぱいなので、枠は本文の幅に合わせて見せる
      const vx = b.type === 'band' ? Math.max(4, (f.left ?? 56) - 8) : b.x - pad;
      const vw = b.type === 'band' ? Math.min(f.W - 4, (f.right ?? f.W - 56) + 8) - vx : b.w + pad * 2;
      Object.assign(d.style, { left: `${vx * z}px`, top: `${oy + fr.y * z}px`, width: `${vw * z}px`, height: `${fr.h * z}px` });
      if (b.hardBreak && (fr.from == null || fr.from === 0) && !fr.c0) d.classList.add('hard');
      if (sel.has(b.id)) d.classList.add('sel');
      if (sel.size > 1 && sel.has(b.id)) d.classList.add('multi');
      if (flowEd?.blk === b) d.classList.add('editing');
      const first = (fr.from == null || fr.from === 0) && !fr.c0;
      if (!first) d.classList.add('cont');
      d.append(gripBtn());
      if (b === firstSel && first && flowEd?.blk !== b) {
        const bar = document.createElement('div');
        bar.className = 'fbar';
        bar.append(gripBtn()); // 細い画面では、横のつまみがこの列に隠れるので、列の先頭のつまみを使う
        if (sel.size > 1) {
          const n = document.createElement('span');
          n.className = 'fcount';
          n.textContent = `${sel.size}個`;
          bar.append(n, sep(),
            blockBtn('up', 'まとめて前へ（Alt+↑）', () => moveBlockBy(b.id, -1)),
            blockBtn('down', 'まとめて後ろへ（Alt+↓）', () => moveBlockBy(b.id, 1)),
            blockBtn('page-up', 'まとめて前のページへ移す', () => moveToPage(b.id, -1)),
            blockBtn('page-down', 'まとめて次のページへ移す', () => moveToPage(b.id, 1)),
            sep(),
            blockBtn('copy', 'まとめて複製（⌘D）', () => duplicateBlock(b.id)),
            blockBtn('clipboard', 'まとめてコピー（⌘C）。貼りたい所を選んで ⌘V', () => copyBlock(b)),
            blockBtn('trash', 'まとめて削除（Delete）', () => deleteBlock(b.id)));
        } else {
          const u = selectedUnit();
          if (u) {
            bar.append(blockBtn('text', '文字を直す（Enter）', () => openFlowEditor(u.id)));
            // 見出し・本文と、太字
            const lv = document.createElement('select');
            lv.className = 'fstyle';
            lv.dataset.tip = '見出し・本文';
            lv.setAttribute('aria-label', '見出し・本文');
            for (const [key, [label]] of Object.entries(LEVELS)) lv.add(new Option(label, key));
            lv.value = levelOf(f, u);
            lv.addEventListener('pointerdown', (e) => e.stopPropagation());
            lv.addEventListener('change', () => setTextStyle({ level: lv.value }));
            const bold = blockBtn('bold', '太字（⌘B）', () => setTextStyle({ bold: !u.bold }));
            bold.setAttribute('aria-pressed', String(!!u.bold));
            bar.append(lv, bold);
            const ul = blockBtn('list', '箇条書き（Enterで次の項目、空のままEnterで終わり）', () => setTextStyle({ list: 'bullet' }));
            const ol = blockBtn('list-num', '番号付きリスト（番号は自動で振り直し）', () => setTextStyle({ list: 'num' }));
            const lines = u.text.split('\n').filter((l) => l.trim());
            ul.setAttribute('aria-pressed', String(lines.length > 0 && lines.every((l) => LIST_RE.test(l) && !NUM_RE.test(l))));
            ol.setAttribute('aria-pressed', String(lines.length > 0 && lines.every((l) => NUM_RE.test(l))));
            bar.append(ul, ol);
            if (blockRank(f, b) < Infinity) bar.append(blockBtn('section', '見出しの下までまとめて選ぶ（まとめてコピー・複製・移動）', () => selectSection(b.id)));
          }
          const tc = b.type === 'band' && (selCell?.bid === b.id ? { ri: selCell.ri, ci: selCell.ci } : (u && cellOfText(b, u)));
          if (tc) {
            const tb = blockBtn('table', '表：行・列の追加と削除', () => { tblOpen = tblOpen === b.id ? null : b.id; fmtOpen = null; drawFlowLayer(); });
            tb.setAttribute('aria-pressed', String(tblOpen === b.id));
            bar.append(tb);
          }
          const fm = blockBtn('format', '書式・間隔・改ページ', () => { fmtOpen = fmtOpen === b.id ? null : b.id; tblOpen = null; drawFlowLayer(); });
          fm.setAttribute('aria-pressed', String(fmtOpen === b.id));
          bar.append(fm, sep());
          bar.append(
            blockBtn('up', '前へ（Alt+↑）', () => moveBlockBy(b.id, -1)),
            blockBtn('down', '後ろへ（Alt+↓）', () => moveBlockBy(b.id, 1)),
            blockBtn('page-up', '前のページへ移す', () => moveToPage(b.id, -1)),
            blockBtn('page-down', '次のページへ移す', () => moveToPage(b.id, 1)),
            sep(),
            blockBtn('page-plus', 'この下に段落を足す', () => addBlockAfter(b.id)),
            blockBtn('copy', '複製（⌘D）', () => duplicateBlock(b.id)),
            blockBtn('clipboard', 'コピー（⌘C）。貼りたい所を選んで ⌘V', () => copyBlock(b)),
            blockBtn('trash', '削除（Delete）', () => deleteBlock(b.id)),
          );
          if (b.type === 'img') bar.firstChild.after(blockBtn('float', '本文から外して、好きな位置に重ねる', () => blockToFloat(f, b.id)));
        }
        if (oy + fr.y * z < 44) bar.classList.add('below');
        d.append(bar);
        if (fmtOpen === b.id && sel.size === 1) { const fp = formatPop(f, b, selectedUnit()); if (bar.classList.contains('below')) fp.classList.add('above'); d.append(fp); }
        if (tblOpen === b.id && sel.size === 1) {
          const c = selCell?.bid === b.id ? { ri: selCell.ri, ci: selCell.ci } : cellOfText(b, selectedUnit());
          if (c) { const tp = tablePop(b, c); if (bar.classList.contains('below')) tp.classList.add('above'); d.append(tp); }
        }
      }
      if (b.type === 'img' && b.id === S.selBlock && sel.size === 1) {
        const h = document.createElement('span');
        h.className = 'fresize';
        h.dataset.tip = 'ドラッグで大きさを変える';
        d.append(h);
      }
      // 帯の中の、直せる文字の場所
      if (b.type === 'band') {
        for (const p of placements(fr)) {
          if (flowEd?.b === p.t) continue;
          const h = document.createElement('div');
          h.className = sel.size === 1 && b.id === S.selBlock && selectedUnit() === p.t ? 'ftext sel' : 'ftext';
          h.dataset.id = b.id;
          h.dataset.tid = p.t.id;
          const n = Math.max(1, p.to - p.from);
          Object.assign(h.style, {
            left: `${(p.t.x - 2 - vx) * z}px`, top: `${(p.top - fr.y) * z}px`, width: `${(p.t.w + 4) * z}px`, height: `${n * p.t.size * p.t.lh * z}px`,
          });
          d.append(h);
        }
        const L = bandLayout(b);
        const by = fr.y - (fr.c0 || 0);
        for (const ec of emptyCells(b)) {
          const top = ec.row.top + bandShiftAt(L, ec.row.top);
          if (fr.c0 != null && (top < fr.c0 - 0.5 || top >= fr.c1 - 0.5)) continue;
          const hh = ec.row.bot - ec.row.top + bandShiftAt(L, ec.row.bot) - bandShiftAt(L, ec.row.top);
          const h = document.createElement('div');
          const on = selCell && selCell.bid === b.id && selCell.ri === ec.ri && selCell.ci === ec.ci && S.selBlock === b.id;
          h.className = on ? 'ftext empty sel' : 'ftext empty';
          h.dataset.id = b.id;
          h.dataset.cell = `${ec.ri}:${ec.ci}`;
          h.dataset.tip = 'ダブルクリックで入力';
          Object.assign(h.style, {
            left: `${(ec.cell.x0 + 1 - vx) * z}px`, top: `${(by + top + 0.5 - fr.y) * z}px`, width: `${(ec.cell.x1 - ec.cell.x0 - 2) * z}px`, height: `${(hh - 1) * z}px`,
          });
          d.append(h);
        }
      }
      flowLayer.append(d);
    }
    drawFloats(f, pi, oy);
    for (const r of markRects(partItem(f, pi))) {
      const m = document.createElement('button');
      m.type = 'button';
      m.className = 'fmark';
      m.dataset.mark = r.m.id;
      m.title = 'クリックで変更前と後を見る';
      Object.assign(m.style, { left: `${(r.x - (r.del ? 2 : 0)) * z}px`, top: `${oy + r.y * z}px`, width: `${(r.w + (r.del ? 4 : 0)) * z}px`, height: `${r.h * z}px` });
      flowLayer.append(m);
    }
  }
  const lastPart = parts.length - 1;
  if (shown.includes(lastPart) && !flowEd) {
    const frags = parts[lastPart] || [];
    const last = frags[frags.length - 1];
    const y = last ? last.y + last.h + 8 : f.m.t;
    if (y + 20 < f.H && !(last && isHolder(last.b))) {
      flowLayer.append(addBtn(f, last ? '段落を足す' : 'クリックして文字を入力', offY(f, lastPart) + y * z, () => addBlockAfter(last ? last.b.id : null), !last));
    }
  }
  syncBlockProps();
}

let fdrag = null;
let lastBlockTap = { id: null, t: 0 };
const layerY = (e) => e.clientY - flowLayer.getBoundingClientRect().top;
function setCurPart(f, part) {
  const pi = S.pages.findIndex((p) => p.flowOf === f.id && p.part === part);
  if (pi < 0 || pi === S.cur) return;
  S.cur = pi;
  $('pageInput').value = String(S.cur + 1);
  markCurrentThumb();
}
// 指で触ったときは、スクロールかタップか分かるまで待つ（つまみ・大きさの角だけはすぐ動かす）
let flowTap = null;
flowLayer.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' && !e.target.closest('.fgrip, .fresize')) {
    flowTap = e.isPrimary ? { x: e.clientX, y: e.clientY } : null;
    return;
  }
  flowDown(e);
});
flowLayer.addEventListener('pointerup', (e) => {
  const t = flowTap;
  flowTap = null;
  if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 10) flowDown(e, true);
});
flowLayer.addEventListener('pointercancel', () => { flowTap = null; });
function flowDown(e, tap = false) {
  if (e.button > 0) return;
  if (S.selAnn) S.selAnn = null;
  const mark = e.target.closest('.fmark');
  if (mark) { e.preventDefault(); openMarkPop(mark.dataset.mark, mark); return; }
  const grip = e.target.closest('.fgrip');
  if (!grip && e.target.closest('.fbar, .flow-convert, .fadd')) return;
  const ecell = e.target.closest('.ftext.empty');
  if (ecell) {
    const [ri, ci] = ecell.dataset.cell.split(':').map(Number);
    const bid = ecell.dataset.id;
    const dbl = lastBlockTap.id === ecell.dataset.cell + bid && e.timeStamp - lastBlockTap.t < 450;
    lastBlockTap = { id: ecell.dataset.cell + bid, t: e.timeStamp };
    const f0 = flowOf(curItem());
    const b0 = f0?.blocks.find((x) => x.id === bid);
    if (!b0) return;
    const again = selCell && selCell.bid === bid && selCell.ri === ri && selCell.ci === ci && S.selBlock === bid;
    if (dbl || again) { e.preventDefault(); typeInCell(b0, ri, ci); return; }
    if (flowEd) closeFlowEditor(true);
    S.selBlock = bid;
    selRange = null;
    selCell = { bid, ri, ci };
    selText = null;
    drawFlowLayer();
    return;
  }
  const hot = e.target.closest('.ftext');
  const el = hot ? hot.closest('.fblock') : e.target.closest('.fblock');
  closeMarkPop();
  if (!el) {
    if (flowEd) closeFlowEditor(true);
    else if (S.selBlock) { S.selBlock = null; selRange = null; drawFlowLayer(); }
    return;
  }
  const f = flowOf(curItem());
  const b = f.blocks.find((x) => x.id === el.dataset.id);
  setCurPart(f, Number(el.dataset.part));
  e.preventDefault();
  // Shift+クリックで、続けて複数選ぶ
  if (e.shiftKey && S.selBlock && S.selBlock !== b.id && !flowEd) {
    selRange = [selRange?.[0] || S.selBlock, b.id];
    drawFlowLayer();
    return;
  }
  if (e.target.closest('.fresize')) {
    flowLayer.setPointerCapture(e.pointerId);
    fdrag = { kind: 'resize', b, f, x0: e.clientX, w0: b.w, ratio: b.h / b.w, before: histState() };
    return;
  }
  const inSel = selectedIds(f).includes(b.id);
  if (grip) {
    flowLayer.setPointerCapture(e.pointerId);
    if (!inSel) { S.selBlock = b.id; selRange = null; }
    fdrag = { kind: 'move', b, f, y0: layerY(e), moved: false, part: el.dataset.part };
    return;
  }
  // 選んであるブロックをもう一度押す・ダブルクリックで直す
  const tapId = hot ? hot.dataset.tid : b.id;
  const dbl = lastBlockTap.id === tapId && e.timeStamp - lastBlockTap.t < 450;
  lastBlockTap = { id: tapId, t: e.timeStamp };
  const single = !selRange;
  if (single && b.type === 'text' && (dbl || S.selBlock === b.id)) { openFlowEditor(b.id); return; }
  if (single && hot && (dbl || (S.selBlock === b.id && selText === hot.dataset.tid))) { openFlowEditor(hot.dataset.tid); return; }
  if (hot) selText = hot.dataset.tid;
  selCell = null;
  if (flowEd) closeFlowEditor(true);
  if (!inSel || dbl) { S.selBlock = b.id; selRange = null; }
  drawFlowLayer();
  if (tap) return;
  // そのままドラッグしても並べ替えられるようにする
  flowLayer.setPointerCapture(e.pointerId);
  fdrag = { kind: 'move', b, f, y0: layerY(e), moved: false, soft: true, part: el.dataset.part };
}
// ドラッグ中に上下の端に近づいたら、自動でスクロールする（端に近いほど速く）
let autoScroll = 0;
let dragLast = null; // カーソルの最後の位置
function dragAutoScroll() {
  window.clearInterval(autoScroll);
  const area = $('pageWrap').parentElement;
  const ar = area.getBoundingClientRect();
  const y = dragLast.clientY;
  const depth = Math.max(ar.top + 60 - y, y - (ar.bottom - 60));
  if (depth <= 0 || !fdrag) return;
  const v = (6 + Math.min(1, depth / 60) * 24) * (y < ar.top + 60 ? -1 : 1);
  autoScroll = window.setInterval(() => {
    if (!fdrag) { window.clearInterval(autoScroll); return; }
    area.scrollTop += v;
  }, 30);
}
// つかんだままスクロールしたとき（端での自動スクロールやホイール）も、カーソルの下に付いてくるようにする
$('pageWrap').parentElement.addEventListener('scroll', () => { if (fdrag?.kind === 'move' && fdrag.moved) dragMove(dragLast); });
// 動かしているブロックの中身（ページの絵の、その部分）を枠の中に写して、何を動かしているか見えるようにする
function addDragGhost(x, f) {
  const sheet = $('flowStack').children[Number(x.dataset.part)];
  if (!sheet || !stack) return;
  const k = sheet.width / parseFloat(sheet.style.width);
  const top = parseFloat(x.style.top) - offY(f, Number(x.dataset.part)), left = parseFloat(x.style.left);
  const w = parseFloat(x.style.width), h = parseFloat(x.style.height);
  const c = document.createElement('canvas');
  c.className = 'fghost';
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(sheet, left * k, top * k, w * k, h * k, 0, 0, c.width, c.height);
  x.prepend(c);
}
function dragMove(e) {
  const z = S.zoom;
  const dy = layerY(e) - fdrag.y0;
  const f = fdrag.f;
  const ids = new Set(groupOf(f, fdrag.b.id));
  const els = [...flowLayer.querySelectorAll('.fblock')].filter((x) => ids.has(x.dataset.id));
  // 左のページ一覧の上に持っていったら、そのページへ移す
  const li = thumbUnder(e, f);
  document.querySelectorAll('#thumbList li.drop-to').forEach((x) => x !== li && x.classList.remove('drop-to'));
  // ページをまたいだブロックは、つかんだ切れ端だけをカーソルについて動かし、残りの切れ端は薄くしてその場に置いておく
  // （全部を同じだけずらすと、別のページの切れ端まで動いて、どこへ動かしているのか分からなくなる）
  for (const x of els) {
    const rest = x.dataset.id === fdrag.b.id && fdrag.part != null && x.dataset.part !== fdrag.part;
    x.classList.toggle('drag-rest', rest);
    x.classList.toggle('dragging', !rest);
    x.style.transform = rest ? '' : `translateY(${dy}px)`;
    if (!rest && !x.querySelector('.fghost')) addDragGhost(x, f);
  }
  if (li) {
    li.classList.add('drop-to');
    fdrag.page = S.pages.find((p) => p.key === li.dataset.key);
    flowLayer.querySelector('.fdrop')?.remove();
    return;
  }
  fdrag.page = null;
  // 落とす場所を線で示す（縦につないだページのどこでも）
  const parts = flowLayout(f);
  const yPx = layerY(e);
  let part = 0;
  parts.forEach((_, i) => { if (yPx >= offY(f, i) - STACK_GAP / 2) part = i; });
  if (!stack) part = curItem().part;
  const y = (yPx - offY(f, part)) / z;
  const frags = (parts[part] || []).filter((fr) => !ids.has(fr.b.id));
  // 前のページから続いている表の切れ端の上には入れられないので、その後ろに入れる
  const under = frags.find((fr) => starts(fr) && y < fr.y + fr.h / 2);
  let lineY = 0;
  if (under) {
    fdrag.at = { page: part, before: under.b };
    lineY = under.y - 3;
  } else if (frags.length) {
    // 次のページへ続いている表の後ろは、続きの終わったところ
    const last = frags[frags.length - 1].b;
    part = lastPartOf(parts, last);
    const end = parts[part].find((fr) => fr.b === last);
    fdrag.at = { page: part, after: last };
    lineY = end.y + end.h + 3;
  } else fdrag.at = null; // 動かしているブロックしかないページ
  let line = flowLayer.querySelector('.fdrop');
  if (!fdrag.at) { line?.remove(); return; }
  if (!line) { line = document.createElement('div'); line.className = 'fdrop'; flowLayer.append(line); }
  line.style.top = `${offY(f, part) + lineY * z}px`;
}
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
  if (fdrag.soft && !fdrag.moved && Math.abs(layerY(e) - fdrag.y0) < 6) return;
  fdrag.moved = true;
  dragLast = { clientX: e.clientX, clientY: e.clientY };
  dragMove(dragLast);
  dragAutoScroll();
});
function thumbUnder(e, f) {
  const li = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('#thumbList li');
  const item = li && S.pages.find((p) => p.key === li.dataset.key);
  return item?.flowOf === f.id ? li : null;
}
async function endFlowDrag() {
  const d = fdrag;
  fdrag = null;
  window.clearInterval(autoScroll);
  document.querySelectorAll('#thumbList li.drop-to').forEach((x) => x.classList.remove('drop-to'));
  if (!d) return;
  if (d.kind === 'move' && d.page) { await moveToPage(d.b.id, 0, d.page.part); drawFlowLayer(); return; }
  if (d.kind === 'resize') {
    if (d.moved) { hist.undo.push(d.before); hist.redo = []; updateHistButtons(); }
    await refreshFlow(d.f);
    return;
  }
  if (!d.moved) { drawFlowLayer(); return; }
  await moveBlocks(d.b.id, d.at);
}
flowLayer.addEventListener('pointerup', endFlowDrag);
flowLayer.addEventListener('pointercancel', () => { fdrag = null; window.clearInterval(autoScroll); drawFlowLayer(); });

// 段落を直す：その場に入力欄を重ね、打つたびに枠の高さとページの流れを直す
const flowEditor = $('flowEditor');
let flowEd = null;
async function openFlowEditor(id, opts = {}) {
  const item = curItem();
  const f = flowOf(item);
  const u = f && findText(f, id);
  if (!u) return;
  const b = u.t, blk = u.blk;
  if (flowEd) await closeFlowEditor(true);
  // 段落の始まりのページで直す
  const has = (fr) => fr.b === blk && (fr.lines ? fr.from === 0 : placements(fr).some((q) => q.t === b));
  const part = flowLayout(f).findIndex((p) => p.some(has));
  const pi = S.pages.findIndex((p) => p.flowOf === f.id && p.part === part);
  if (pi >= 0) S.cur = pi;
  flowEd = { b, blk, f, before: opts.before || histState(), orig: opts.isNew ? null : b.text };
  S.selBlock = blk.id;
  closeMarkPop();
  flowEditor.value = b.text;
  flowEditor.hidden = false;
  await render();
  flowEditor.focus();
  const n = flowEditor.value.length;
  flowEditor.setSelectionRange(n, n);
}
function placeFlowEditor() {
  const { b, blk, f } = flowEd;
  const fr = (flowLayout(f)[curItem().part] || []).find((x) => x.b === blk && (x.lines ? x.from === 0 : placements(x).some((q) => q.t === b)));
  const p = fr && placements(fr).find((x) => x.t === b);
  if (!p) { flowEditor.style.visibility = 'hidden'; return; }
  const z = S.zoom;
  Object.assign(flowEditor.style, {
    visibility: 'visible',
    left: `${b.x * z}px`, top: `${offY(f, curItem().part) + p.top * z}px`, width: `${b.w * z + 1}px`,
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
  const { b, blk, f, before, orig } = flowEd;
  flowEd = null;
  window.clearTimeout(flowInputTimer);
  flowEditor.hidden = true;
  b.text = save ? flowEditor.value.replace(/\s+$/, '') : orig ?? '';
  // 空のマスに入れかけて何も書かなかったときは、その文字の場所ごと消す
  if (!b.text.trim() && blk.type === 'band' && orig === null) blk.texts = blk.texts.filter((x) => x !== b);
  if (!b.text.trim() && blk.type === 'text' && !b.holder) {
    // 空になった段落は消す（白紙のページの空の段落は、ページごと残す）
    removeBlocks(f, new Set([b.id]));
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
// リストの行で Enter：次の項目の記号・番号を自動で入れる。中身が空の項目で Enter・Backspace：記号を外す
function editorSet(value, caret) {
  flowEditor.value = value;
  flowEditor.setSelectionRange(caret, caret);
  flowEditor.dispatchEvent(new Event('input'));
}
function listKey(e) {
  const v = flowEditor.value, a = flowEditor.selectionStart, z = flowEditor.selectionEnd;
  if (a !== z || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return false;
  const ls = v.lastIndexOf('\n', a - 1) + 1;
  let le = v.indexOf('\n', a);
  if (le < 0) le = v.length;
  const line = v.slice(ls, le);
  const m = line.match(LIST_RE);
  if (!m) return false;
  const rest = line.slice(m[0].length);
  if (e.key === 'Enter' && !e.shiftKey) {
    if (!rest.trim()) { editorSet(renumber(v.slice(0, ls) + v.slice(ls + m[0].length)), ls); return true; }
    const n = line.match(NUM_RE);
    const next = n ? `${n[1]}${Number(n[2]) + 1}${n[3]}${n[4] || ' '}` : `${m[1]}${m[2]}${m[3]}`;
    const out = renumber(`${v.slice(0, a)}\n${next}${v.slice(a)}`);
    editorSet(out, a + 1 + next.length);
    return true;
  }
  if (e.key === 'Backspace' && a === ls + m[0].length) {
    editorSet(renumber(v.slice(0, ls) + v.slice(ls + m[0].length)), ls);
    return true;
  }
  return false;
}
flowEditor.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if ((e.key === 'Enter' || e.key === 'Backspace') && listKey(e)) { e.preventDefault(); return; }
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
  const b = findText(f, m.bid)?.t;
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
// 添削の版に残すもの：文字と、ページごとの並び
const snapVersion = (f) => ({
  texts: Object.fromEntries(textUnits(f).map(({ t }) => [t.id, t.text])),
  order: f.blocks.map((b) => b.id),
  pages: pageLists(f).map((p) => ({ lead: p.lead, ids: p.bs.map((b) => b.id) })),
});
function renderAiPanel() {
  if (!aiPanel || aiPanel.hidden) return;
  const f = flowOf(curItem());
  const vl = $('aiVersions');
  const cl = $('aiChanges');
  vl.innerHTML = '';
  cl.innerHTML = '';
  $('aiEmpty').hidden = !!f?.versions?.length;
  if (!f) {
    $('aiEmpty').textContent = '添削すると、ここに版の履歴と変更点が並びます。このページは添削の前に編集モードに変わります。';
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
  const owner = findText(f, m.bid)?.blk;
  const part = flowLayout(f).findIndex((p) => p.some((fr) => fr.b === owner));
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
  for (const { t } of textUnits(f)) if (t.id in v.texts) t.text = v.texts[t.id];
  const by = new Map(f.blocks.map((b) => [b.id, b]));
  if (v.pages && v.order.length === by.size && v.order.every((x) => by.has(x))) {
    setPageLists(f, v.pages.map((p) => ({ lead: p.lead, bs: p.ids.map((x) => by.get(x)) })));
  } else if (v.order) {
    // その版のあとにブロックを足したり消したりしたとき（と、前の版で作った文書）は、順番だけを戻す
    const pos = new Map(v.order.map((x, i) => [x, i]));
    const inV = f.blocks.filter((b) => pos.has(b.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id));
    let k = 0;
    reorderBlocks(f, f.blocks.map((b) => (pos.has(b.id) ? inV[k++] : b)));
  }
  f.marks = structuredClone(v.marks || []);
  f.curVer = n;
  closeMarkPop();
  await refreshFlow(f);
  say(n ? `第${n}版に切り替えました` : '原文に戻しました（版の履歴は残っています）');
}

// 添削する範囲（編集モードになっていなければ、先に変える）
async function prepareAi() {
  if (!S.pages.length) return null;
  if (flowEd) await closeFlowEditor(true);
  if (!flowOf(curItem())) await convertToFlow([S.cur]);
  const f = flowOf(curItem());
  if (!f) return null;
  const scope = $('aiScope').value;
  const onPage = new Set((flowLayout(f)[curItem().part] || []).map((fr) => fr.b.id));
  const targets = textUnits(f).filter((u) => u.t.text.trim() && (scope === 'all' || onPage.has(u.blk.id))).map((u) => u.t);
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
  manualJob = { mode: job.mode, ids: job.targets.map((b) => b.id) };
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
    const f = (manualJob && flowWith(new Set(manualJob.ids))) || flowOf(curItem());
    if (!f) throw new Error('先に「コピー」を押してから、返事を貼り付けてください');
    const ids = new Set(manualJob?.ids || textUnits(f).map((u) => u.t.id));
    const targets = textUnits(f).map((u) => u.t).filter((t) => ids.has(t.id));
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
    applyAiResult(flowWith(new Set(targets.map((t) => t.id))) || f, mode, data, targets);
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
    f.versions = [{ label: '原文', time: Date.now(), ...snapVersion(f), marks: [] }];
    f.curVer = 0;
  }
  // 前の版の印は残す（版ごとに色を変えて見分けられるようにする）
  f.marks = f.marks || [];
  const ver = f.versions.length;
  let n = 0;
  for (const e of data.edits || []) {
    const b = findText(f, e.id)?.t;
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
    // 並べ替えは、添削した範囲のブロックの中だけで行う（表などの帯の中の文字は、帯ごと動かす）
    const owner = (id) => findText(f, id)?.blk.id;
    const ids = new Set(targets.map((b) => owner(b.id)));
    const order = [...new Set(data.order.map(owner))].filter((x) => ids.has(x));
    const rest = [...new Set(targets.map((b) => owner(b.id)))].filter((x) => !order.includes(x));
    const pos = new Map([...order, ...rest].map((x, i) => [x, i]));
    const sorted = f.blocks.filter((b) => pos.has(b.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id));
    let k = 0;
    const next = f.blocks.map((b) => (pos.has(b.id) ? sorted[k++] : b));
    moved = next.some((b, i) => b !== f.blocks[i]);
    reorderBlocks(f, next);
  }
  f.versions.push({
    label: AI_MODES[mode] || '添削', time: Date.now(), color: VCOLORS[(ver - 1) % VCOLORS.length],
    summary: [data.summary, moved ? '段落の順番を入れ替えました。' : ''].filter(Boolean).join(' '),
    ...snapVersion(f), marks: structuredClone(f.marks),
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
    if (b.type === 'img' || (b.type === 'band' && !fr.lines && fr.c0 == null && !b.texts.some(edited) && !bandLayout(b).cuts.length)) {
      const img = await embedImage(S.assets[b.src]);
      page.drawImage(img, { x: b.x, y: f.H - fr.y - b.h, width: b.w, height: b.h });
      continue;
    }
    if (b.type === 'band' && !fr.lines) {
      const k = BAND_K;
      const c = document.createElement('canvas');
      c.width = Math.ceil(b.w * k);
      c.height = Math.ceil(fr.h * k);
      const ctx = c.getContext('2d');
      await drawBand(ctx, { ...fr, y: 0 }, k);
      const png = await new Promise((ok) => c.toBlob(ok, 'image/png'));
      const img = await out.embedPng(new Uint8Array(await png.arrayBuffer()));
      page.drawImage(img, { x: b.x, y: f.H - fr.y - fr.h, width: c.width / k, height: c.height / k });
      continue;
    }
    const u = fr.t || b;
    if (!u.text.trim()) continue;
    const k = 4, extra = 24;
    const c = document.createElement('canvas');
    c.width = Math.ceil((u.w + extra) * k);
    c.height = Math.ceil(fr.h * k);
    const ctx = c.getContext('2d');
    ctx.scale(k, k);
    ctx.translate(-u.x, -fr.y);
    drawTextFrag(ctx, fr, 1);
    const png = await new Promise((ok) => c.toBlob(ok, 'image/png'));
    const img = await out.embedPng(new Uint8Array(await png.arrayBuffer()));
    page.drawImage(img, { x: u.x, y: f.H - fr.y - fr.h, width: c.width / k, height: c.height / k });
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
  const restack = (S.tool === 'block') !== (name === 'block') && !!flowOf(curItem());
  // 編集モードに入ったときの中身を覚えておく（「終わる」で、直したかどうかを見るため）
  if (name === 'block' && S.tool !== 'block') { editStart = null; joinFlows(); editStart = editSig(); }
  S.tool = name;
  if (S.colors[name]) S.color = S.colors[name];
  document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === name)));
  if (name !== 'select') S.selAnn = null;
  drawOverlay();
  drawFlowLayer();
  if (restack) render().then(() => { if (stack) scrollToPart(flowOf(curItem()), curItem().part); });
  else if (name === 'block') autoConvert();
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
  showSize(size);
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
    if (S.pageNo) {
      const t = await textImage(out, pageNoText(indices.indexOf(i), indices.length), 10, '#555555', false);
      placeImage(t.img, 0.5 - t.w / 2 / DW, (DH - 22 - t.h / 2) / DH, t.w, t.h);
    }
  }
  return out.save();
}

/* ----- 保存：開いたファイルにそのまま上書き（Chrome・Edge）。できないブラウザーはダウンロード ----- */
const canPick = typeof window.showSaveFilePicker === 'function' && window.isSecureContext;
let fileHandle = null; // 上書きするファイル
let nextHandle = null; // 開いている途中のファイル
let overwriteOk = false; // このファイルへの上書きを確かめたか
const PDF_TYPES = [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }];
async function pickOpen() {
  if (typeof window.showOpenFilePicker !== 'function') return $('openInput').click();
  let h;
  try {
    [h] = await window.showOpenFilePicker({ types: PDF_TYPES, excludeAcceptAllOption: false });
  } catch (err) {
    if (err?.name !== 'AbortError') $('openInput').click();
    return;
  }
  nextHandle = h;
  await loadFile(openFresh, await h.getFile());
}
function useHandle(h) {
  fileHandle = h || null;
  overwriteOk = false;
  store.set('handle', fileHandle).catch(() => {});
  syncSaveLabel();
}
function syncSaveLabel() {
  const btn = $('exportBtn');
  const name = fileHandle?.name;
  btn.querySelector('.long').textContent = canPick ? '保存' : 'PDFを書き出す';
  btn.querySelector('.short').textContent = canPick ? '保存' : '書き出す';
  btn.dataset.tip = canPick ? (name ? `「${name}」に上書き保存（⌘S）` : '保存先を選んで保存（⌘S）') : 'PDFをダウンロード（⌘S）';
  $('saveAsBtn').hidden = !canPick;
}
// 元のファイルに初めて上書きするときだけ確かめる
function confirmOverwrite(name) {
  const d = $('overwriteDialog');
  $('owName').textContent = name;
  d.showModal();
  return new Promise((res) => {
    const done = (v) => { d.close(); res(v); };
    $('owOk').onclick = () => done('ok');
    $('owAs').onclick = () => done('as');
    $('owCancel').onclick = () => done(null);
    d.oncancel = () => res(null);
  });
}
async function askWrite(h) {
  if (h.queryPermission && (await h.queryPermission({ mode: 'readwrite' })) !== 'granted') {
    if ((await h.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('ファイルに書き込む許可がありませんでした');
  }
}
async function writeTo(h, bytes) {
  const w = await h.createWritable();
  await w.write(new Blob([bytes], { type: 'application/pdf' }));
  await w.close();
}
async function exportPdf(opts = {}) {
  if (!S.pages.length) return say('先にPDFを開いてください');
  closeEditor(true);
  if (flowEd) await closeFlowEditor(true);
  try {
    // 保存先を先に決める（ファイル選びの画面はボタンを押した直後でないと出せないため）
    let h = null;
    if (canPick && !opts.download) {
      if (fileHandle && !opts.as) {
        if (!overwriteOk) {
          const ans = await confirmOverwrite(fileHandle.name);
          if (!ans) return false;
          if (ans === 'ok') { overwriteOk = true; h = fileHandle; }
        } else h = fileHandle;
      }
      if (!h) {
        try {
          h = await window.showSaveFilePicker({ suggestedName: `${baseName()}${fileHandle ? '-edited' : ''}.pdf`, types: PDF_TYPES });
        } catch (err) {
          if (err?.name === 'AbortError') return false;
          throw err;
        }
      }
    }
    if (h) await askWrite(h);
    setSaved('保存中…');
    const bytes = await buildPdf(S.pages.map((_, i) => i));
    if (h) {
      await writeTo(h, bytes);
      if (h !== fileHandle) { useHandle(h); overwriteOk = true; }
      setSaved(`「${h.name}」に保存しました`);
      say(`「${h.name}」に保存しました（⌘S でまた上書き）`);
    } else {
      download(new Blob([bytes], { type: 'application/pdf' }), `${baseName()}-edited.pdf`);
      setSaved('ダウンロードしました');
    }
    return true;
  } catch (err) {
    console.error(err);
    say(`保存に失敗しました: ${err.message}`);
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

/* ----- 印刷・置換・文字数・ページ番号 ----- */
async function printPdf() {
  if (!S.pages.length) return say('先にPDFを開いてください');
  closeEditor(true);
  if (flowEd) await closeFlowEditor(true);
  say('印刷の準備をしています…');
  try {
    const bytes = await buildPdf(S.pages.map((_, i) => i));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    $('printFrame')?.remove();
    const fr = document.createElement('iframe');
    fr.id = 'printFrame';
    fr.title = '印刷用';
    fr.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
    fr.addEventListener('load', () => window.setTimeout(() => {
      try {
        fr.contentWindow.focus();
        fr.contentWindow.print();
        say('');
      } catch {
        // 印刷画面を出せないブラウザーでは、別タブでPDFを開く（そこから印刷）
        window.open(url, '_blank');
        say('別のタブでPDFを開きました。そこから印刷してください');
      }
    }, 300));
    fr.src = url;
    document.body.append(fr);
  } catch (err) {
    console.error(err);
    say(`印刷の準備に失敗しました: ${err.message}`);
  }
}

const pageNoText = (i, n = S.pages.length) => `${i + 1} / ${n}`;
function drawPageNos() {
  const box = $('pageNos');
  box.replaceChildren();
  $('pageNoBtn').querySelector('span').textContent = S.pageNo ? 'ページ番号を外す' : 'ページ番号を入れる';
  if (!S.pageNo || !S.pages.length) return;
  const put = (i, top) => {
    const n = document.createElement('span');
    n.textContent = pageNoText(i);
    n.style.top = `${top}px`;
    n.style.fontSize = `${10 * S.zoom}px`;
    box.append(n);
  };
  if (stack) {
    stack.tops.forEach((t, part) => {
      const i = S.pages.findIndex((p) => p.flowOf === stack.fid && p.part === part);
      if (i >= 0) put(i, t + stack.ph - 22 * S.zoom);
    });
  } else put(S.cur, view.H - 22 * S.zoom);
}
function togglePageNo() {
  S.pageNo = !S.pageNo;
  drawPageNos();
  scheduleSave();
  say(S.pageNo ? 'ページ番号を入れました（下の真ん中・書き出しや印刷にも入ります）' : 'ページ番号を外しました');
}

// 編集モードの文字と、文字の書き込み
function* editableTexts() {
  for (const f of Object.values(S.flows)) for (const u of textUnits(f)) yield { f, obj: u.t, key: 'text' };
  for (const p of S.pages) for (const a of p.anns) if ((a.type === 'text' || a.type === 'note') && typeof a.text === 'string') yield { obj: a, key: 'text' };
}
const countIn = (text, q) => (q ? text.split(q).length - 1 : 0);
function openReplace() {
  if (!S.pages.length) return say('先にPDFを開いてください');
  const d = $('replaceDialog');
  const sel = flowEd ? flowEditor.value.slice(flowEditor.selectionStart, flowEditor.selectionEnd) : '';
  if (sel && !sel.includes('\n')) $('repFind').value = sel;
  else if (!$('repFind').value) $('repFind').value = $('searchInput').value.trim();
  updateReplaceInfo();
  d.showModal();
  $('repFind').select();
}
function updateReplaceInfo() {
  const q = $('repFind').value;
  let n = 0;
  for (const e of editableTexts()) n += countIn(e.obj[e.key], q);
  const hasPlain = S.pages.some((p) => !p.flowOf);
  $('repInfo').textContent = !q ? '' : n ? `${n}か所 見つかりました` : '見つかりません';
  $('repNote').hidden = !hasPlain;
  $('repGo').disabled = !n;
}
async function doReplace() {
  const q = $('repFind').value, w = $('repWith').value;
  if (!q) return;
  commit();
  let n = 0;
  const touched = new Set();
  for (const e of editableTexts()) {
    const c = countIn(e.obj[e.key], q);
    if (!c) continue;
    n += c;
    e.obj[e.key] = e.obj[e.key].split(q).join(w);
    if (e.f) {
      touched.add(e.f);
      if (e.f.marks?.length) e.f.marks = e.f.marks.filter((m) => m.bid !== e.obj.id);
    }
  }
  $('replaceDialog').close();
  if (touched.size) {
    for (const f of touched) { syncFlowPages(f.id); refreshFlowThumbs(f.id); }
    await renderAll();
  } else render();
  scheduleSave();
  say(`${n}か所を置き換えました（⌘Z で元に戻せます）`);
}

const countChars = (t) => t.replace(/\s/g, '').length;
async function showCount() {
  if (!S.pages.length) return say('先にPDFを開いてください');
  let all = 0;
  for (const p of S.pages) {
    const f = p.flowOf && flowOf(p);
    if (f) continue;
    const tc = await (await getPage(p)).getTextContent();
    all += countChars(tc.items.map((it) => it.str).join(''));
    for (const a of p.anns) if (a.type === 'text') all += countChars(a.text || '');
  }
  for (const f of Object.values(S.flows)) for (const u of textUnits(f)) all += countChars(u.t.text);
  const cur = curItem();
  let here = 0;
  const f = flowOf(cur);
  if (f) {
    const sel = new Set(S.tool === 'block' ? selectedIds(f) : []);
    if (sel.size) {
      for (const u of textUnits(f)) if (sel.has(u.blk.id)) here += countChars(u.t.text);
      return say(`文字数（空白・改行を除く）　選んだブロック ${here.toLocaleString()}字 ／ 全体 ${all.toLocaleString()}字`);
    }
  }
  say(`文字数（空白・改行を除く）　全体 ${all.toLocaleString()}字・${S.pages.length}ページ`);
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
  if (S.tool === 'block' && flowOf(curItem())) return insertFloat(src, pxW, pxH, widthPt);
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

on('openBtn', 'click', pickOpen);
on('emptyOpenBtn', 'click', pickOpen);
on('saveAsBtn', 'click', needDoc(() => exportPdf({ as: true })));
on('downloadBtn', 'click', needDoc(() => exportPdf({ download: true })));
on('mergeBtn', 'click', needDoc(() => $('mergeInput').click()));
on('exportBtn', 'click', exportPdf);
on('extractBtn', 'click', needDoc(extractPdf));
on('saveAnnBtn', 'click', saveAnns);
on('loadAnnBtn', 'click', needDoc(() => $('annInput').click()));
on('closeBtn', 'click', goHome);
on('homeBtn', 'click', (e) => { e.preventDefault(); goHome(); });
on('convertFlowBtn', 'click', needDoc(() => setTool('block')));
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
on('printBtn', 'click', needDoc(printPdf));
on('replaceBtn', 'click', needDoc(openReplace));
on('countBtn', 'click', needDoc(showCount));
on('pageNoBtn', 'click', needDoc(togglePageNo));
on('repFind', 'input', updateReplaceInfo);
on('repCancel', 'click', () => $('replaceDialog').close());
on('repGo', 'click', doReplace);
on('repWith', 'keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!$('repGo').disabled) doReplace(); } });
on('repFind', 'keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('repWith').focus(); } });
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
on('openInput', 'change', (e) => withFile(e.target, openFresh));
// 最初の画面の「サンプルで試す」
document.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', async () => {
  try {
    const res = await fetch(`samples/${b.dataset.sample}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await loadFile(openFresh, new File([await res.arrayBuffer()], b.dataset.name, { type: 'application/pdf' }));
  } catch (err) {
    console.error(err);
    say(`サンプルを開けませんでした: ${err.message}`);
  }
}));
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
// 編集モードの「終わる」：直したところがあれば、保存するか確かめてから終わる
function editSig(ids) {
  const out = {};
  for (const f of Object.values(S.flows)) {
    if (ids && !(f.id in ids)) continue;
    if (!f.paged) pinPages(f);
    out[f.id] = JSON.stringify(f.blocks.map((b) => [b.id, b.gap, b.lead || 0, !!b.breakBefore, !!b.hardBreak, b.w, b.src, b.type === 'band' ? b.texts : b.text, b.type === 'text' && [b.size, b.bold, b.level, b.align, b.lh, b.font, b.underline, b.color]]));
  }
  return out;
}
async function finishEditing() {
  if (flowEd) await closeFlowEditor(true);
  const start = editStart || {};
  const now = editSig(start);
  const isEdited = (u) => u.t.orig == null || edited(u.t);
  // 前からあったページは中身を比べ、編集モードに入ってからブロックにしたページは直した文字があるかで見る
  const changed = Object.keys(start).some((id) => now[id] !== start[id])
    || Object.values(S.flows).some((f) => !(f.id in start) && textUnits(f).some(isEdited));
  if (!changed) { setTool('select'); return; }
  const n = Object.values(S.flows).reduce((k, f) => k + textUnits(f).filter(isEdited).length, 0);
  $('doneSum').textContent = n ? `直した文字は ${n} か所です。` : '';
  $('doneDialog').showModal();
}
on('flowDoneBtn', 'click', finishEditing);
on('doneCancel', 'click', () => $('doneDialog').close());
on('doneLater', 'click', () => { $('doneDialog').close(); setTool('select'); say('編集を終わりました（内容はこのブラウザーに保存されています）'); });
on('doneSave', 'click', async () => {
  $('doneDialog').close();
  const ok = await exportPdf();
  if (ok) { setTool('select'); say('保存して、編集を終わりました'); }
});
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
  const menu = k === 'escape' && !e.isComposing && document.querySelector('.menu[open]');
  if (menu) { menu.removeAttribute('open'); menu.querySelector('summary').focus(); return; }
  // 書き出し・開くは、入力欄にいても効かせる
  if (mod && k === 's') { e.preventDefault(); document.activeElement?.blur?.(); exportPdf({ as: e.shiftKey }); return; }
  if (mod && k === 'o') { e.preventDefault(); pickOpen(); return; }
  if (mod && k === 'p' && S.pages.length) { e.preventDefault(); document.activeElement?.blur?.(); printPdf(); return; }
  if (mod && (k === 'h' || (e.altKey && e.code === 'KeyF')) && S.pages.length) { e.preventDefault(); openReplace(); return; }
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.isComposing) return;
  if (k === 'escape' && !markPop.hidden) { closeMarkPop(); return; }
  if (k === 'escape' && S.tool === 'block' && S.selAnn) { S.selAnn = null; drawFlowLayer(); return; }
  if (mod && k === 'v' && S.tool === 'block' && blockClip && flowOf(curItem())) { e.preventDefault(); pasteBlock(); return; }
  if (S.tool === 'block' && S.selBlock && selectedBlock()) {
    const b = selectedBlock();
    if (k === 'enter' && selCell?.bid === b.id) { e.preventDefault(); typeInCell(b, selCell.ri, selCell.ci); return; }
    if (k === 'enter' && (b.type === 'text' || b.texts?.length)) { e.preventDefault(); openFlowEditor(b.type === 'text' ? b.id : b.texts[0].id); return; }
    if (k === 'delete' || k === 'backspace') { e.preventDefault(); deleteBlock(b.id); return; }
    if (e.altKey && (k === 'arrowup' || k === 'arrowdown')) { e.preventDefault(); moveBlockBy(b.id, k === 'arrowup' ? -1 : 1); return; }
    if (mod && k === 'd') { e.preventDefault(); duplicateBlock(b.id); return; }
    if (mod && k === 'c') { e.preventDefault(); copyBlock(b); return; }
    if (mod && k === 'b' && selectedUnit()) { e.preventDefault(); setTextStyle({ bold: !selectedUnit().bold }); return; }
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
  // ドロップしたファイルにも上書きできるよう、取れるときはファイルの場所も受け取る（await の前に呼ぶ必要がある）
  const hp = !S.pages.length && e.dataTransfer.items?.length === 1 && e.dataTransfer.items[0].getAsFileSystemHandle ? e.dataTransfer.items[0].getAsFileSystemHandle() : null;
  const files = [...e.dataTransfer.files].filter((x) => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
  if (hp && files.length === 1) { const h = await hp.catch(() => null); if (h?.kind === 'file') nextHandle = h; }
  if (!files.length) return say('PDFファイルをドロップしてください');
  for (const f of files) await loadFile(S.pages.length ? mergeFile : openFresh, f);
});

window.addEventListener('beforeunload', () => { if (saveTimer) saveNow(); });

/* ---------- 起動 ---------- */
syncSaveLabel();
setTool('select');
updateHistButtons();
restore()
  .then((ok) => {
    // はじめて来た人には、最初に使い方ガイドを見せる
    if (!ok && !guideSeen()) openGuide(0);
    return ok ? renderAll() : render();
  })
  .catch((err) => { console.error(err); render(); });
// 動作確認用（?debug のときだけ）
document.querySelector('.canvas-area').addEventListener('scroll', () => syncCurFromScroll(), { passive: true });
// ページの外（灰色のところ）を押したら、ブロックの選択を外す
document.querySelector('.canvas-area').addEventListener('pointerdown', (e) => {
  if (S.tool !== 'block' || !e.target.isConnected) return;
  const path = e.composedPath();
  if (path.some((n) => n.id === 'pageWrap' || n.id === 'searchResults' || n.classList?.contains('viewbar') || n.classList?.contains('hint'))) return;
  if (flowEd) closeFlowEditor(true);
  else if (S.selBlock || S.selAnn) { S.selBlock = null; selRange = null; fmtOpen = null; S.selAnn = null; drawFlowLayer(); }
});
if (location.search.includes('debug')) window.__mekuru = { S, flowLayout, wrapBlock, textUnits, buildPdf, readGrid, bandPixels };
