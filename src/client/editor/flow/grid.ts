import type { BandBlock, BandText } from '../model';
import { newCanvas } from '../util';
import { assetImg } from './draw';
import { textH0 } from './measure';

// 表。帯の下地の罫線から、行とマスを読み取る。場所は帯の左上から（pt）で、s は下地の絵の 1pt あたりの px

export type Cell = { x0: number; x1: number; r0: number; r1: number }; // r0 から r1 までが、右の罫線
export type Row = { top: number; bot: number; end: number; cells: Cell[] }; // end は、下の罫線の終わり
type Grid = { s: number; rows: Row[] };

const grids = new Map<string, Grid | null>(); // null は、表ではない帯
const reading = new Set<string>();
// 読み終わるまでは null を返して、表だったら redraw を呼ぶ
export function gridOf(b: BandBlock, redraw?: () => void) {
  const key = `${b.bg}:${b.w}`;
  if (!grids.has(key) && !reading.has(key)) {
    reading.add(key);
    void readGrid(b).catch(() => null).then((g) => {
      grids.set(key, g);
      reading.delete(key);
      if (g) redraw?.();
    });
  }
  return grids.get(key) ?? null;
}

async function pixelsOf(id: string) {
  const img = await assetImg(id);
  const ctx = newCanvas(img.width, img.height).getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  return { data: ctx.getImageData(0, 0, img.width, img.height).data, PW: img.width, PH: img.height };
}
async function readGrid(b: BandBlock): Promise<Grid | null> {
  const { data, PW, PH } = await pixelsOf(b.bg);
  const s = PW / b.w;
  const dk = (x: number, y: number) => { const i = (y * PW + x) * 4; return data[i] + data[i + 1] + data[i + 2] < 680; };
  const minRun = Math.max(30 * s, PW * 0.12);
  // 横の罫線：暗い点が長く続く行
  const hl: { y0: number; y1: number; xa: number; xb: number }[] = [];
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
  const rows: Row[] = [];
  for (let i = 0; i + 1 < hl.length; i++) {
    const A = hl[i], B = hl[i + 1];
    const ya = A.y1 + 1, yb = B.y0 - 1, h = yb - ya + 1;
    if (h < 6 * s) continue;
    const xa = Math.max(A.xa, B.xa), xb = Math.min(A.xb, B.xb);
    if (xb - xa < minRun) continue;
    // 縦の罫線：マスの高さのほとんどが暗い列
    const vl: { x0: number; x1: number }[] = [];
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
    const cells: Cell[] = [];
    for (let j = 0; j + 1 < vl.length; j++) {
      const x0 = vl[j].x1 + 1, x1 = vl[j + 1].x0 - 1;
      if (x1 - x0 >= 8 * s) cells.push({ x0: x0 / s, x1: (x1 + 1) / s, r0: vl[j + 1].x0 / s, r1: (vl[j + 1].x1 + 1) / s });
    }
    if (!cells.length) continue;
    rows.push({ top: ya / s, bot: (yb + 1) / s, end: (B.y1 + 1) / s, cells });
  }
  return rows.length ? { s, rows } : null;
}

export const midOf = (t: BandText) => t.y0 + textH0(t) / 2;
const inRow = (row: Row, y: number) => y >= row.top - 1 && y <= row.bot + 1;
const inCell = (cell: Cell, x: number) => x >= cell.x0 - 1 && x <= cell.x1 + 1;
export const textsInRow = (b: BandBlock, row: Row) => b.texts.filter((t) => inRow(row, midOf(t)));

// 文字が入っているマス
export function cellOfText(b: BandBlock, t: BandText) {
  const rows = gridOf(b)?.rows ?? [];
  const ri = rows.findIndex((row) => inRow(row, midOf(t)));
  const ci = ri < 0 ? -1 : rows[ri].cells.findIndex((cell) => inCell(cell, t.x + 1));
  return ci < 0 ? null : { ri, ci };
}
// まだ文字の場所がない、空のマス
export const emptyCells = (b: BandBlock, g: Grid) => g.rows.flatMap((row, ri) => {
  const texts = textsInRow(b, row);
  return row.cells.map((cell, ci) => ({ ri, ci, row, cell })).filter(({ cell }) => !texts.some((t) => inCell(cell, t.x + 1)));
});
