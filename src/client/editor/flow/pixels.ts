import type { Page } from '../model';
import { viewportOf } from '../pdf';
import type { PageView } from '../pdfPage';
import { clamp, newCanvas } from '../util';
import { BAND_K as K } from './draw';

// ページの絵の点を調べる（ページをブロックに分けるため）

// noText なら、文字を描かずに、罫線・背景・図だけの下地にする（文字を直したときに使う）
export async function paintPage(page: PageView, item: Page, noText: boolean) {
  const viewport = viewportOf(page, item, K);
  const ctx = newCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)).getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (noText) ctx.fillText = ctx.strokeText = () => {};
  await page.render({ canvasContext: ctx, viewport }).promise;
  return ctx;
}

export type Pixels = ReturnType<typeof readPixels>;
export function readPixels(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas, image = ctx.getImageData(0, 0, width, height), { data } = image;
  const at = (x: number, y: number) => (y * width + x) * 4;
  return {
    width, height, data, at,
    // pt から、点の番号へ
    x: (pt: number) => clamp(Math.round(pt * K), 0, width - 1),
    y: (pt: number) => clamp(Math.round(pt * K), 0, height - 1),
    // 赤・緑・青のどれかが limit より暗いか
    under(x: number, y: number, limit: number) {
      const p = at(x, y);
      return data[p] < limit || data[p + 1] < limit || data[p + 2] < limit;
    },
    // 濃さ（白が0、黒が765）
    depth(x: number, y: number) {
      const p = at(x, y);
      return 765 - data[p] - data[p + 1] - data[p + 2];
    },
    // x2 と y2 の点は塗らない
    fill(x1: number, y1: number, x2: number, y2: number, [r, g, b]: number[]) {
      for (let y = Math.max(0, y1); y < Math.min(height, y2); y++) {
        for (let x = Math.max(0, x1); x < Math.min(width, x2); x++) {
          const p = at(x, y);
          data[p] = r;
          data[p + 1] = g;
          data[p + 2] = b;
        }
      }
    },
    // 塗ったところを、元の絵にも写す
    save: () => ctx.putImageData(image, 0, 0),
  };
}

// 横1列に、何か描かれている点が count 個はあるか
export function hasInk(px: Pixels, y: number, count: number) {
  let n = 0;
  for (let x = 0; x < px.width; x++) if (px.under(x, y, 245) && ++n >= count) return true;
  return false;
}
// 範囲の中に、横の罫線か縦の罫線があるか（単位は pt）。幅か高さの6割より長く続いていれば、線とみなす
export function hasRule(px: Pixels, y1: number, y2: number, x1: number, x2: number) {
  const left = px.x(x1), right = px.x(x2);
  for (let y = px.y(y1); y <= px.y(y2); y++) {
    let n = 0;
    for (let x = left; x < right; x++) if (px.under(x, y, 200) || px.data[px.at(x, y)] < 235) n++;
    if (n > (right - left) * 0.6) return true;
  }
  return false;
}
export function hasBorder(px: Pixels, x1: number, x2: number, y1: number, y2: number) {
  const top = px.y(y1), bottom = px.y(y2);
  for (let x = px.x(x1); x < px.x(x2); x++) {
    let n = 0;
    for (let y = top; y < bottom; y++) if (px.under(x, y, 200)) n++;
    if (n > (bottom - top) * 0.6) return true;
  }
  return false;
}
// (x, y) から dir の向きに、色が変わる所（表のマスの線や、背景の端）を探す。なければ null（単位は pt）
export function edgeFrom(px: Pixels, x: number, y: number, dir: 1 | -1) {
  const { data } = px, row = px.y(y), from = px.at(px.x(x), row);
  for (let u = px.x(x); u > 0 && u < px.width - 1; u += dir) {
    const p = px.at(u, row);
    if (Math.abs(data[p] - data[from]) + Math.abs(data[p + 1] - data[from + 1]) + Math.abs(data[p + 2] - data[from + 2]) >= 40) return u / K;
  }
  return null;
}
