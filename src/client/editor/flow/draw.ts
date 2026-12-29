import type { BandBlock, BoxFrag, Flow } from '../model';
import { blankPage, type PageView } from '../pdfPage';
import { newId, S } from '../state';
import { loadImg } from '../util';
import { flowLayout, type Placement, placements } from './layout';
import { markColor, markRects } from './marks';
import { bandLayout, blockFont, edited, lineX, textW } from './measure';

type Ctx = CanvasRenderingContext2D;

// ブロックの画像。大きくなりすぎる絵は JPEG にする
const images = new Map<string, Promise<HTMLImageElement>>();
export function assetImg(id: string) {
  let img = images.get(id);
  if (!img) images.set(id, (img = loadImg(S.assets[id])));
  return img;
}
export function addAsset(c: HTMLCanvasElement) {
  const id = newId('img');
  const png = c.toDataURL('image/png');
  S.assets[id] = png.length > 1.5e6 ? c.toDataURL('image/jpeg', 0.9) : png;
  return id;
}

export function drawLines(ctx: Ctx, p: Placement, scale: number) {
  const { t } = p;
  const lh = t.size * t.lh;
  ctx.font = blockFont(t, t.size * scale);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = t.color;
  for (let i = p.from; i < p.to; i++) {
    const s = p.lines[i].s.replace(/\s+$/, '');
    const x = lineX(t, s, p.lines[i].ind);
    const y = (p.top + (i - p.from + 0.5) * lh) * scale;
    ctx.fillText(s, x * scale, y);
    if (t.underline && s) ctx.fillRect(x * scale, y + t.size * 0.62 * scale, textW(t, s) * scale, Math.max(1, t.size * 0.06 * scale));
  }
}

export const BAND_K = 3; // 帯の絵を、1pt あたり何点の細かさで作るか
// 帯を描く。直していなければ元の絵をそのまま、直した文字だけ下地の上に描き直す。skip は、描かない文字（入力欄を重ねているもの）
type BandFrag = BoxFrag & { b: BandBlock };
export const isBand = (fr: BoxFrag): fr is BandFrag => fr.b.type === 'band';
export async function drawBand(ctx: Ctx, fr: BandFrag, scale: number, skip?: string) {
  const { b, y, h, c0 } = fr;
  if (c0 != null) {
    // ページをまたいで分かれた切れ端：帯全体を、その切れ端の範囲だけ見えるように描く
    ctx.save();
    ctx.beginPath();
    ctx.rect(-1e5, y * scale, 2e5, h * scale);
    ctx.clip();
    await drawBand(ctx, { b, y: y - c0, h }, scale, skip);
    ctx.restore();
    return;
  }
  const src = await assetImg(b.src);
  const L = bandLayout(b);
  if (!L.cuts.length && !b.texts.some((t) => edited(t) || t.id === skip)) {
    ctx.drawImage(src, b.x * scale, y * scale, b.w * scale, b.h * scale);
    return;
  }
  const bg = await assetImg(b.bg);
  const s = bg.width / b.w;
  const X = b.x * scale, W = b.w * scale;
  let prev = 0, off = 0;
  const seg = (a: number, z: number) => {
    if (z - a < 0.01) return;
    ctx.drawImage(bg, 0, a * s, bg.width, (z - a) * s, X, (y + a + off) * scale, W, (z - a) * scale + 0.6);
  };
  for (const c of L.cuts) {
    seg(prev, c.y);
    // 切れ目の1列を伸ばして、罫線や背景の色ごと高さを足す
    ctx.drawImage(bg, 0, Math.min(bg.height - 1, Math.floor(c.y * s)), bg.width, 1, X, (y + c.y + off) * scale, W, c.d * scale + 0.6);
    off += c.d;
    prev = c.y;
  }
  seg(prev, b.h);
  const shown = new Map(placements(fr).map((p) => [p.t.id, p]));
  for (const t of b.texts) {
    if (t.id === skip) continue;
    if (edited(t)) { drawLines(ctx, shown.get(t.id)!, scale); continue; }
    for (const q of t.boxes) {
      ctx.drawImage(src, q.x * s, q.y * s, q.w * s, q.h * s, (b.x + q.x) * scale, (y + q.y + L.sh[t.id]) * scale, q.w * scale, q.h * scale);
    }
  }
}

function paintMarks(ctx: Ctx, f: Flow, part: number, scale: number) {
  for (const r of markRects(f, part)) {
    ctx.fillStyle = markColor(f, r.m);
    ctx.globalAlpha = r.del ? 0.9 : 0.25;
    ctx.fillRect(r.x * scale, r.y * scale, r.w * scale, r.h * scale);
    ctx.globalAlpha = 1;
    if (!r.del) ctx.fillRect(r.x * scale, (r.y + r.h - 1.2) * scale, r.w * scale, 1.2 * scale);
  }
}

// 編集モードのページを、pdf.js のページと同じ形にする。marks は、添削の印も描くとき
export type DrawOptions = { skip?: string; marks?: boolean };
export function flowPage(f: Flow, part: number, { skip, marks }: DrawOptions = {}): PageView {
  const frags = () => flowLayout(f)[part] ?? [];
  return {
    ...blankPage({ w: f.W, h: f.H }),
    render({ canvasContext: ctx, viewport }) {
      let stop = false;
      async function paint() {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, viewport.width, viewport.height);
        const scale = viewport.width / f.W;
        for (const fr of frags()) {
          if (fr.lines) {
            if (fr.t.id !== skip) drawLines(ctx, placements(fr)[0], scale);
          } else if (isBand(fr)) {
            await drawBand(ctx, fr, scale, skip).catch((err) => console.error(err));
          } else {
            const img = await assetImg(fr.b.src).catch(() => null);
            if (img && !stop) ctx.drawImage(img, fr.b.x * scale, fr.y * scale, fr.b.w * scale, fr.b.h * scale);
          }
          if (stop) throw Object.assign(new Error('cancelled'), { name: 'RenderingCancelledException' });
        }
        if (marks) paintMarks(ctx, f, part, scale);
      }
      return { promise: paint(), cancel() { stop = true; } };
    },
    getTextContent: async () => ({
      items: frags().flatMap(placements).map((p) => ({ str: p.lines.slice(p.from, p.to).map((l) => l.s).join('') })),
    }),
  };
}
