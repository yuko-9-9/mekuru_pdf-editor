import type { TableOp } from '../../editorApi';
import { say, UNDO } from '../../ui';
import { commit, histState } from '../history';
import type { BandBlock, BandText, Flow } from '../model';
import { refreshFlow } from '../screen';
import { curFlow, newId, S } from '../state';
import { newCanvas } from '../util';
import { deleteBlock } from './blocks';
import { addAsset, assetImg } from './draw';
import { type Cell, gridOf, midOf, type Row, textsInRow } from './grid';
import { dropMarks } from './marks';
import { editText, endText } from './text';

function bandOf(id: string) {
  const f = curFlow(), b = f?.blocks.find((x) => x.id === id);
  return f && b?.type === 'band' ? { f, b } : null;
}

// 空のマスに文字を入れる。書式は、同じ行のほかの文字に合わせる
function newCellText(b: BandBlock, row: Row, cell: Cell): BandText {
  const near = textsInRow(b, row);
  const like = near.find((t) => !t.bold) ?? near[0] ?? b.texts.find((t) => !t.bold) ?? b.texts[0];
  const { size = 10.5, font = 'sans', color = '#1c2024' } = like ?? {}, lh = Math.min(like?.lh ?? 1.5, 1.6);
  const pad = Math.min(4, (cell.x1 - cell.x0) * 0.1);
  const y0 = Math.max(row.top + 0.5, (row.top + row.bot) / 2 - (size * lh) / 2);
  return {
    id: newId('t'), text: '', orig: '', size, font, bold: false, color, lh, align: 'left',
    x: cell.x0 + pad, w: cell.x1 - cell.x0 - pad * 2, y0, n0: 1, boxes: [], cut: Math.min(row.bot - 0.3, y0 + size * lh),
  };
}
export async function typeInCell(id: string, ri: number, ci: number) {
  const b = bandOf(id)?.b;
  const row = b && gridOf(b)?.rows[ri], cell = row?.cells[ci];
  if (!b || !row || !cell) return;
  const before = histState();
  const t = newCellText(b, row, cell);
  b.texts.push(t);
  S.selCell = null;
  S.selText = t.id;
  await editText(t.id, { before, isNew: true });
}

// 行と列を足す・消す。表の絵を切ってつなぎ直して、文字もずらす
export async function tableOp(op: TableOp, id: string, ri: number, ci: number) {
  const hit = bandOf(id), g = hit && gridOf(hit.b), row = g?.rows[ri], cell = row?.cells[ci];
  if (!g || !row || !cell) return;
  const { f, b } = hit;
  await endText();
  if ((op === 'delRow' && g.rows.length === 1) || (op === 'delCol' && row.cells.length === 1)) return deleteBlock(id);
  const pics = { bg: await assetImg(b.bg), src: await assetImg(b.src) };
  commit();
  if (op === 'rowAbove' || op === 'rowBelow' || op === 'delRow') changeRow(f, b, pics, g.s, row, op);
  else changeCol(f, b, pics, g.s, cell, op);
  b.plain = false;
  S.selBlock = id;
  await refreshFlow(f);
  const done: Record<TableOp, string> = {
    rowAbove: '上に行を足しました', rowBelow: '下に行を足しました', delRow: '行を削除しました',
    colLeft: '左に列を足しました', colRight: '右に列を足しました', delCol: '列を削除しました',
  };
  say(`${done[op]}（${UNDO}元に戻せます）`);
}

type Pics = { bg: HTMLImageElement; src: HTMLImageElement };
// 絵の一切れ。どこからどこまで（px）を、どの長さで描くか（なければ、そのまま）
type Piece = [pic: HTMLImageElement, from: number, to: number, len?: number];
function join(pieces: Piece[], down: boolean) {
  const [{ width, height }] = pieces[0];
  const total = pieces.reduce((n, [, from, to, len = to - from]) => n + len, 0);
  const c = down ? newCanvas(width, total) : newCanvas(total, height);
  const ctx = c.getContext('2d')!;
  let at = 0;
  for (const [pic, from, to, len = to - from] of pieces) {
    if (to > from && len > 0) {
      if (down) ctx.drawImage(pic, 0, from, width, to - from, 0, at, width, len);
      else ctx.drawImage(pic, from, 0, to - from, height, at, 0, len, height);
    }
    at += len;
  }
  return addAsset(c);
}
// 元の絵と、文字を抜いた下地を、同じように作り直す
function redraw(b: BandBlock, pics: Pics, cut: (pic: HTMLImageElement) => Piece[], down: boolean) {
  b.bg = join(cut(pics.bg), down);
  b.src = join(cut(pics.src), down);
}
function removeTexts(f: Flow, b: BandBlock, out: (t: BandText) => boolean) {
  dropMarks(f, new Set(b.texts.filter(out).map((t) => t.id)));
  b.texts = b.texts.filter((t) => !out(t));
}

// s は、1pt あたりの px
function changeRow(f: Flow, b: BandBlock, pics: Pics, s: number, row: Row, op: 'rowAbove' | 'rowBelow' | 'delRow') {
  const top = Math.round(row.top * s), end = Math.round(row.end * s); // マスと、その下の罫線
  const { height } = pics.bg, h = (end - top) / s;
  const shift = (t: BandText, by: number) => {
    t.y0 += by;
    if (t.cut != null) t.cut += by;
    t.boxes = t.boxes.map((q) => ({ ...q, y: q.y + by }));
  };
  if (op === 'delRow') {
    removeTexts(f, b, (t) => midOf(t) >= row.top - 0.5 && midOf(t) < row.end);
    for (const t of b.texts) if (midOf(t) >= row.end) shift(t, -h);
    redraw(b, pics, (pic) => [[pic, 0, top], [pic, end, height]], true);
    b.h -= h;
    return;
  }
  const at = op === 'rowBelow' ? end : top;
  for (const t of b.texts) if (midOf(t) >= at / s) shift(t, h);
  redraw(b, pics, (pic) => [[pic, 0, at], [pics.bg, top, end], [pic, at, height]], true);
  b.h += h;
}

function changeCol(f: Flow, b: BandBlock, pics: Pics, s: number, cell: Cell, op: 'colLeft' | 'colRight' | 'delCol') {
  const [c0, c1, r0, r1] = [cell.x0, cell.x1, cell.r0, cell.r1].map((v) => Math.round(v * s)); // マスの中と、右の罫線
  const { width } = pics.bg;
  const inCol = (t: BandText) => t.x + 1 >= cell.x0 - 1 && t.x + 1 < cell.r0;
  const move = (t: BandText, to: (x: number) => number) => {
    t.x = to(t.x);
    if (t.x0 != null) {
      t.x0 = to(t.x0);
      t.indent = t.x - t.x0;
    }
  };
  if (op === 'delCol') {
    removeTexts(f, b, inCol);
    // 狭くなった分は、両端の1列を伸ばして、表を真ん中に寄せる
    const gone = r1 - c0, left = Math.round(gone / 2);
    for (const t of b.texts) {
      const by = (t.x >= cell.r1 - 1 ? left - gone : left) / s;
      move(t, (x) => x + by);
      t.boxes = t.boxes.map((q) => ({ ...q, x: q.x + by }));
    }
    redraw(b, pics, (pic) => [[pic, 0, 1, left], [pic, 0, c0], [pic, r1, width], [pic, width - 1, width, gone - left]], false);
    return;
  }
  // 足すときは、表の幅はそのままで、選んだ列を半分ずつに分ける。文字は、足した列の反対側に残す
  const wide = c1 - c0, line = r1 - r0, right = op === 'colRight';
  const w1 = Math.max(4, Math.floor((wide - line) / 2)), w2 = Math.max(4, wide - line - w1);
  const x0 = (right ? c0 : c0 + w1 + line) / s, k = (right ? w1 : w2) / wide;
  for (const t of b.texts.filter(inCol)) {
    move(t, (x) => x0 + (x - cell.x0) * k);
    t.w = Math.max(8, t.w * k);
    if (t.w0 != null) t.w0 = Math.max(8, t.w0 * k);
    t.boxes = [];
    t.restyled = true;
  }
  redraw(b, pics, (pic) => [[pic, 0, c0], [right ? pic : pics.bg, c0, c1, w1], [pic, r0, r1], [right ? pics.bg : pic, c0, c1, w2], [pic, r0, width]], false);
}
