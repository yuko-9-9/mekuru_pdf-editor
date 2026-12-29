import { PAGE_GAP } from '../flow';
import { say, setUi } from '../ui';
import { dropHits, syncUi } from './bars';
import { syncFlowPages } from './flow/sheets';
import { editingView, flowView } from './flow/view';
import type { Flow, Page } from './model';
import { getPage, viewportOf } from './pdf';
import type { PageView, View } from './pdfPage';
import { scheduleSave } from './saving';
import { curItem, flowOf, isSheet, S, sheetIndex, view } from './state';
import { $, newCanvas } from './util';

// ページの絵を描いて、画面に出す

// 細かい画面でもぼやけないように、画面の点の数に合わせて描き始める
function draw(canvas: HTMLCanvasElement, page: PageView, viewport: View) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(viewport.width * dpr);
  canvas.height = Math.floor(viewport.height * dpr);
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;
  const canvasContext = canvas.getContext('2d')!;
  canvasContext.setTransform(dpr, 0, 0, dpr, 0, 0);
  return page.render({ canvasContext, viewport });
}

let run = 0; // 何回目の描き直しか。描いているあいだに次が始まったら、前のはやめる
let task: ReturnType<typeof draw> | null = null; // #pdfCanvas に描いているところ

// いま見ているページを描き直す
export async function render() {
  const mine = ++run;
  const item = curItem();
  const f = S.tool === 'block' ? flowOf(item) : null;
  const opts = { skip: S.editing?.b.id, marks: true };
  if (!f) S.stack = null;
  if (f) {
    // 編集モードでは、文書のページを縦につなげて表示する（ページをまたいでドラッグできるように）
    const zoom = S.zoom;
    const pages = S.pages.filter((p) => isSheet(p, f)).sort((a, b) => a.part - b.part);
    const sheets = await Promise.all(pages.map(async (p) => {
      const canvas = newCanvas(0, 0), page = await getPage(p, opts);
      await draw(canvas, page, viewportOf(page, p, zoom)).promise;
      return canvas;
    }));
    if (mine !== run) return;
    view.W = f.W * zoom;
    view.H = f.H * zoom;
    S.stack = { id: f.id, sheets, tops: sheets.map((_, i) => i * (view.H + PAGE_GAP)) };
  } else if (item) {
    const page = await getPage(item, opts);
    if (mine !== run) return;
    const vp = viewportOf(page, item, S.zoom);
    task?.cancel();
    const now = (task = draw($('pdfCanvas'), page, vp));
    try {
      await now.promise;
    } catch (err) {
      if (err instanceof Error && err.name === 'RenderingCancelledException') return;
      throw err;
    } finally {
      if (task === now) task = null;
    }
    if (mine !== run) return;
    view.W = vp.width;
    view.H = vp.height;
  } else {
    const canvas = $<HTMLCanvasElement>('pdfCanvas');
    canvas.width = canvas.height = 0;
    canvas.style.width = canvas.style.height = '0';
  }
  drawOverlay();
  drawPageNos();
}
// ページの並びや中身が大きく変わったあとに呼ぶ
export async function renderAll() {
  dropHits();
  syncUi();
  await render();
}
// ブロックを変えたあとに呼ぶ
export async function refreshFlow(f: Flow) {
  syncFlowPages(f);
  await render();
  scheduleSave();
}

// ページの上に重ねるもの（書き込みと、編集モードの層）を描き直す。ページの絵とずれないように、描いたときの大きさと倍率も渡す
export function drawOverlay() {
  const item = curItem();
  setUi({
    view: { id: item?.key ?? '', w: view.W, h: view.H, zoom: S.zoom },
    anns: (item?.anns ?? []).map((a) => ({ ...a })),
    selAnn: S.selAnn,
    sheets: S.stack?.sheets ?? [],
    flow: flowView(drawOverlay),
    editing: editingView(),
  });
  syncUi();
}

// ページ番号。i は何ページ目か（0から）
export const pageNoText = (i: number, count = S.pages.length) => `${i + 1} / ${count}`;
function drawPageNos() {
  const { stack } = S, y = view.H - 22 * S.zoom;
  const at = (i: number, top: number) => ({ text: pageNoText(i), top: top + y });
  const nos = stack ? stack.tops.map((top, part) => at(sheetIndex(stack, part), top)) : [at(S.cur, 0)];
  setUi({ pageNos: S.pageNo && S.pages.length ? nos : [] });
}
export function togglePageNo() {
  S.pageNo = !S.pageNo;
  syncUi();
  drawPageNos();
  scheduleSave();
  say(S.pageNo ? 'ページ番号を入れました（下の真ん中・書き出しや印刷にも入ります）' : 'ページ番号を外しました');
}

// 左の一覧に出す、ページの小さい絵
export async function thumb(id: string) {
  const item = S.pages.find((p: Page) => p.key === id);
  if (!item) return null;
  const page = await getPage(item);
  const viewport = viewportOf(page, item, 0.3);
  const canvas = newCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
  return canvas;
}
