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
  color: '#ffdd33',
  selected: new Set(), // page index set for extract
};

const byDoc = (id) => S.docs.find((d) => d.id === id);
const curItem = () => S.pages[S.cur];

function say(msg) {
  notice.textContent = msg;
  if (msg) window.clearTimeout(say.t), (say.t = window.setTimeout(() => (notice.textContent = ''), 5000));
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

async function loadDoc(name, buf) {
  const bytes = new Uint8Array(buf);
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const lib = await PDFLib.PDFDocument.load(bytes.slice());
  const doc = { id: `d${uid++}`, name, bytes, pdf, lib };
  S.docs.push(doc);
  return doc;
}

async function openFresh(file) {
  S.docs = [];
  S.pages = [];
  S.selected = new Set();
  S.cur = 0;
  const doc = await loadDoc(file.name, await file.arrayBuffer());
  for (let n = 1; n <= doc.pdf.numPages; n++) {
    S.pages.push({ key: `${doc.id}-p${n}`, docId: doc.id, num: n, rot: 0, anns: [] });
  }
  $('dropHint').style.display = 'none';
  say('');
}

async function mergeFile(file) {
  if (!S.pages.length) return openFresh(file);
  const doc = await loadDoc(file.name, await file.arrayBuffer());
  for (let n = 1; n <= doc.pdf.numPages; n++) {
    S.pages.push({ key: `${doc.id}-p${n}`, docId: doc.id, num: n, rot: 0, anns: [] });
  }
}

async function withFile(input, fn) {
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  try {
    await fn(f);
    await renderAll();
  } catch (e) {
    say(`読み込みに失敗: ${e.message}`);
  }
}

async function render() {
  if (!S.pages.length) {
    status.textContent = '未読込';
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
  overlay.setAttribute('viewBox', `0 0 ${vp.width} ${vp.height}`);
  overlay.style.width = `${vp.width}px`;
  overlay.style.height = `${vp.height}px`;
  drawOverlay(item, vp.width, vp.height);
  $('pageTotal').textContent = String(S.pages.length);
  $('pageInput').value = String(S.cur + 1);
  $('zoomLabel').textContent = `${Math.round(S.zoom * 100)}%`;
  const names = [...new Set(S.pages.map((p) => byDoc(p.docId).name))].join(' + ');
  status.textContent = `${names} — 全${S.pages.length}頁（表示 ${S.cur + 1}頁目）`;
  markCurrentThumb();
}

async function renderThumb(li, item) {
  const doc = byDoc(item.docId);
  const pdfPage = await doc.pdf.getPage(item.num);
  const vp = pdfPage.getViewport({ scale: 0.14, rotation: (pdfPage.rotate + item.rot) % 360 });
  const c = li.querySelector('canvas');
  c.width = Math.floor(vp.width);
  c.height = Math.floor(vp.height);
  await pdfPage.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
}

async function renderAll() {
  await render();
  const list = $('thumbList');
  list.innerHTML = '';
  S.pages.forEach((p, i) => {
    const li = document.createElement('li');
    li.dataset.i = String(i);
    li.innerHTML =
      `<canvas></canvas><div class="thumb-row"></div>`;
    const row = li.querySelector('.thumb-row');
    const label = document.createElement('span');
    label.textContent = `p${i + 1}`;
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.title = '抽出対象';
    chk.checked = S.selected.has(i);
    chk.addEventListener('change', () => {
      chk.checked ? S.selected.add(i) : S.selected.delete(i);
    });
    const up = document.createElement('button');
    up.textContent = '上へ';
    up.addEventListener('click', () => movePage(i, -1));
    const down = document.createElement('button');
    down.textContent = '下へ';
    down.addEventListener('click', () => movePage(i, 1));
    const rot = document.createElement('button');
    rot.textContent = '回転';
    rot.addEventListener('click', () => rotatePage(i));
    const del = document.createElement('button');
    del.textContent = '削除';
    del.addEventListener('click', () => deletePage(i));
    const go = document.createElement('button');
    go.textContent = '開く';
    go.addEventListener('click', () => { S.cur = i; render(); });
    row.append(label, chk, go, up, down, rot, del);
    list.append(li);
    renderThumb(li, p).catch(() => {});
  });
  markCurrentThumb();
}

function markCurrentThumb() {
  document.querySelectorAll('#thumbList li').forEach((li) => {
    li.classList.toggle('cur', Number(li.dataset.i) === S.cur);
  });
}

async function movePage(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= S.pages.length) return;
  const [p] = S.pages.splice(i, 1);
  S.pages.splice(j, 0, p);
  const sel = new Set();
  S.selected.forEach((x) => {
    if (x === i) sel.add(j);
    else if (x === j) sel.add(i);
    else sel.add(x);
  });
  S.selected = sel;
  S.cur = j;
  await renderAll();
}

async function rotatePage(i) {
  S.pages[i].rot = (S.pages[i].rot + 90) % 360;
  await renderAll();
}

async function deletePage(i) {
  if (S.pages.length <= 1) {
    say('最後の1頁は削除できません');
    return;
  }
  S.pages.splice(i, 1);
  const sel = new Set();
  S.selected.forEach((x) => { if (x < i) sel.add(x); else if (x > i) sel.add(x - 1); });
  S.selected = sel;
  S.cur = Math.min(S.cur, S.pages.length - 1);
  await renderAll();
}

async function doSearch() {
  const q = $('searchInput').value.trim();
  const box = $('searchResults');
  box.innerHTML = '';
  if (!q || !S.pages.length) return;
  $('searchInfo').textContent = '検索中…';
  const hits = [];
  for (let i = 0; i < S.pages.length; i++) {
    const p = S.pages[i];
    const pdfPage = await byDoc(p.docId).pdf.getPage(p.num);
    const tc = await pdfPage.getTextContent();
    const text = tc.items.map((it) => it.str).join('');
    let n = 0, at = 0;
    while ((at = text.indexOf(q, at)) >= 0) { n++; at += q.length; }
    if (n) hits.push({ i, n });
  }
  $('searchInfo').textContent = hits.length ? `${hits.length}頁で一致` : '一致なし';
  hits.forEach(({ i, n }) => {
    const b = document.createElement('button');
    b.textContent = `p${i + 1}（${n}件）`;
    b.addEventListener('click', () => { S.cur = i; render(); });
    box.append(b);
  });
  if (hits.length) { S.cur = hits[0].i; render(); }
}

const NS = 'http://www.w3.org/2000/svg';
function el(name, attrs) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function drawOverlay(item, W, H) {
  overlay.innerHTML = '';
  for (const a of item.anns) {
    if (a.type === 'hi') {
      overlay.append(el('rect', {
        x: a.x * W, y: a.y * H, width: a.w * W, height: a.h * H,
        fill: a.color, opacity: 0.45, 'data-id': a.id,
      }));
    } else if (a.type === 'note') {
      const g = el('g', { 'data-id': a.id });
      g.append(el('circle', { cx: a.x * W, cy: a.y * H, r: 9, fill: a.color, stroke: '#333' }));
      const t = el('text', { x: a.x * W + 14, y: a.y * H + 5, 'font-size': 14, fill: '#111', 'data-id': a.id });
      t.textContent = a.text;
      t.style.paintOrder = 'stroke';
      t.style.stroke = '#fff';
      t.style.strokeWidth = '3px';
      g.append(t);
      const title = el('title', {});
      title.textContent = a.text;
      g.append(title);
      overlay.append(g);
    } else if (a.type === 'ink') {
      const d = a.points.map((p, k) => `${k ? 'L' : 'M'}${p[0] * W} ${p[1] * H}`).join(' ');
      overlay.append(el('path', {
        d, fill: 'none', stroke: a.color, 'stroke-width': 3,
        'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'data-id': a.id,
      }));
    }
  }
}

function svgPoint(evt) {
  const r = overlay.getBoundingClientRect();
  const vb = overlay.viewBox.baseVal;
  return {
    x: ((evt.clientX - r.left) / r.width) * vb.width,
    y: ((evt.clientY - r.top) / r.height) * vb.height,
    W: vb.width,
    H: vb.height,
  };
}

let gesture = null;
overlay.addEventListener('pointerdown', (evt) => {
  if (!S.pages.length || S.tool === 'select') return;
  evt.preventDefault();
  overlay.setPointerCapture(evt.pointerId);
  const { x, y, W, H } = svgPoint(evt);
  if (S.tool === 'note') {
    curItem().anns.push({
      id: `a${uid++}`, type: 'note',
      x: x / W, y: y / H,
      text: $('noteText').value.trim() || 'メモ', color: S.color,
    });
    render();
    return;
  }
  gesture = { x0: x / W, y0: y / H, points: [[x / W, y / H]] };
});
overlay.addEventListener('pointermove', (evt) => {
  if (!gesture) return;
  const { x, y, W, H } = svgPoint(evt);
  gesture.points.push([x / W, y / H]);
});
overlay.addEventListener('pointerup', (evt) => {
  if (!gesture) return;
  const { x, y, W, H } = svgPoint(evt);
  const item = curItem();
  if (S.tool === 'hi') {
    const x1 = Math.min(gesture.x0, x / W), y1 = Math.min(gesture.y0, y / H);
    const w = Math.abs(x / W - gesture.x0), h = Math.abs(y / H - gesture.y0);
    if (w > 0.005 && h > 0.005) {
      item.anns.push({ id: `a${uid++}`, type: 'hi', x: x1, y: y1, w, h, color: S.color });
    }
  } else if (S.tool === 'pen') {
    gesture.points.push([x / W, y / H]);
    if (gesture.points.length > 1) {
      item.anns.push({ id: `a${uid++}`, type: 'ink', points: gesture.points, color: S.color });
    }
  }
  gesture = null;
  render();
});
overlay.addEventListener('dblclick', (evt) => {
  const t = evt.target.closest('[data-id]');
  if (!t) return;
  const item = curItem();
  item.anns = item.anns.filter((a) => a.id !== t.getAttribute('data-id'));
  render();
  say('注釈を削除（ダブルクリック）');
});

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

// メモの文字はPDF標準フォントだと日本語が出せないので、画像にして貼る
const noteCache = new Map();
async function noteImage(out, text) {
  if (noteCache.has(text)) return noteCache.get(text);
  const px = 12 * 4; // 12pt を4倍の解像度で描く
  const font = `${px}px system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif`;
  const c = document.createElement('canvas');
  let ctx = c.getContext('2d');
  ctx.font = font;
  const pad = px * 0.25;
  c.width = Math.ceil(ctx.measureText(text).width + pad * 2);
  c.height = Math.ceil(px * 1.4);
  ctx = c.getContext('2d');
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = px * 0.2;
  ctx.strokeStyle = '#fff';
  ctx.strokeText(text, pad, c.height / 2);
  ctx.fillStyle = '#111';
  ctx.fillText(text, pad, c.height / 2);
  const png = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  const img = await out.embedPng(new Uint8Array(await png.arrayBuffer()));
  const res = { img, w: c.width / 4, h: c.height / 4 };
  noteCache.set(text, res);
  return res;
}

async function buildPdf(indices) {
  const out = await PDFLib.PDFDocument.create();
  noteCache.clear();
  for (const i of indices) {
    const item = S.pages[i];
    const src = byDoc(item.docId).lib;
    const [copied] = await out.copyPages(src, [item.num - 1]);
    const orig = copied.getRotation().angle;
    const R = (((orig + item.rot) % 360) + 360) % 360;
    copied.setRotation(PDFLib.degrees(R));
    out.addPage(copied);
    const page = out.getPage(out.getPageCount() - 1);
    const box = page.getCropBox();
    const map = pageMapper(box, R);
    // 画面上の幅・高さ（回転後）
    const [DW, DH] = R % 180 ? [box.height, box.width] : [box.width, box.height];
    for (const a of item.anns) {
      const c = PDFLib.rgb(...Object.values(hexRgb(a.color)));
      if (a.type === 'hi') {
        const [x1, y1] = map(a.x, a.y);
        const [x2, y2] = map(a.x + a.w, a.y + a.h);
        page.drawRectangle({
          x: Math.min(x1, x2), y: Math.min(y1, y2),
          width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), color: c, opacity: 0.4,
        });
      } else if (a.type === 'note') {
        const [cx, cy] = map(a.x, a.y);
        page.drawCircle({ x: cx, y: cy, size: 9, color: c, borderColor: PDFLib.rgb(0.2, 0.2, 0.2), borderWidth: 1 });
        const { img, w, h } = await noteImage(out, a.text);
        // ラベルの左下（画面上）を基準に、ページの回転を打ち消す向きで置く
        const [lx, ly] = map(a.x + 12 / DW, a.y + (h / 2) / DH);
        page.drawImage(img, { x: lx, y: ly, width: w, height: h, rotate: PDFLib.degrees(R) });
      } else if (a.type === 'ink' && a.points.length > 1) {
        const pts = a.points.map(([u, v]) => map(u, v));
        for (let k = 1; k < pts.length; k++) {
          page.drawLine({
            start: { x: pts[k - 1][0], y: pts[k - 1][1] },
            end: { x: pts[k][0], y: pts[k][1] },
            thickness: 3, color: c, lineCap: PDFLib.LineCapStyle.Round,
          });
        }
      }
    }
  }
  return out.save();
}

async function exportPdf() {
  if (!S.pages.length) return say('先にPDFを開いてください');
  try {
    const bytes = await buildPdf(S.pages.map((_, i) => i));
    download(new Blob([bytes], { type: 'application/pdf' }), 'edited.pdf');
  } catch (err) {
    console.error(err);
    say(`書き出しに失敗しました: ${err.message}`);
  }
}

async function extractPdf() {
  const idx = [...S.selected].sort((a, b) => a - b).filter((i) => S.pages[i]);
  if (!idx.length) return say('抽出する頁にチェックを入れてください');
  try {
    const bytes = await buildPdf(idx);
    download(new Blob([bytes], { type: 'application/pdf' }), 'extract.pdf');
  } catch (err) {
    console.error(err);
    say(`抽出に失敗しました: ${err.message}`);
  }
}

function saveAnns() {
  if (!S.pages.length) return say('先にPDFを開いてください');
  const data = { pages: S.pages.map((p) => ({ key: p.key, anns: p.anns })) };
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), 'annotations.json');
}

async function loadAnns(file) {
  const data = JSON.parse(await file.text());
  const byKey = new Map(data.pages.map((p) => [p.key, p.anns]));
  let n = 0;
  for (const p of S.pages) {
    if (byKey.has(p.key)) { p.anns = byKey.get(p.key); n++; }
  }
  say(n ? `${n}頁の注釈を読み込み` : '一致する頁がありません');
  await render();
}

function setTool(name) {
  S.tool = name;
  for (const [id, t] of [['toolSelect', 'select'], ['toolHi', 'hi'], ['toolNote', 'note'], ['toolPen', 'pen']]) {
    $(id).classList.toggle('on', t === name);
  }
}

$('openBtn').addEventListener('click', () => $('openInput').click());
$('mergeBtn').addEventListener('click', () => {
  if (!S.pages.length) return say('先にPDFを開いてください');
  $('mergeInput').click();
});
$('exportBtn').addEventListener('click', exportPdf);
$('extractBtn').addEventListener('click', extractPdf);
$('saveAnnBtn').addEventListener('click', saveAnns);
$('loadAnnBtn').addEventListener('click', () => {
  if (!S.pages.length) return say('先にPDFを開いてください');
  $('annInput').click();
});
$('openInput').addEventListener('change', (e) => withFile(e.target, openFresh));
$('mergeInput').addEventListener('change', (e) => withFile(e.target, mergeFile));
$('annInput').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) await loadAnns(f);
});
$('prevBtn').addEventListener('click', () => {
  if (S.cur > 0) { S.cur--; render(); }
});
$('nextBtn').addEventListener('click', () => {
  if (S.cur < S.pages.length - 1) { S.cur++; render(); }
});
$('pageInput').addEventListener('change', (e) => {
  const n = Number(e.target.value);
  if (n >= 1 && n <= S.pages.length) { S.cur = n - 1; render(); }
});
$('zoomInBtn').addEventListener('click', () => { S.zoom = Math.min(3, S.zoom + 0.2); render(); });
$('zoomOutBtn').addEventListener('click', () => { S.zoom = Math.max(0.4, S.zoom - 0.2); render(); });
$('fitBtn').addEventListener('click', async () => {
  if (!S.pages.length) return;
  const item = curItem();
  const pdfPage = await byDoc(item.docId).pdf.getPage(item.num);
  const base = pdfPage.getViewport({ scale: 1, rotation: (pdfPage.rotate + item.rot) % 360 });
  const wrap = $('pageWrap').parentElement.clientWidth - 32;
  S.zoom = Math.max(0.4, Math.min(3, wrap / base.width));
  render();
});
$('rotateBtn').addEventListener('click', () => {
  if (S.pages.length) rotatePage(S.cur);
});
$('searchBtn').addEventListener('click', doSearch);
$('searchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
$('toolSelect').addEventListener('click', () => setTool('select'));
$('toolHi').addEventListener('click', () => setTool('hi'));
$('toolNote').addEventListener('click', () => setTool('note'));
$('toolPen').addEventListener('click', () => setTool('pen'));
$('annColor').addEventListener('input', (e) => (S.color = e.target.value));
$('clearAnnBtn').addEventListener('click', () => {
  if (S.pages.length) { curItem().anns = []; render(); }
});

window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  const f = [...(e.dataTransfer?.files ?? [])].find((x) => x.type === 'application/pdf');
  if (!f) return say('PDFファイルをドロップしてください');
  try {
    S.pages.length ? await mergeFile(f) : await openFresh(f);
    await renderAll();
  } catch (err) {
    say(`読み込みに失敗: ${err.message}`);
  }
});

render();
