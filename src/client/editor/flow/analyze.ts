import { LIST_RE } from '../../lists';
import type { BandBlock, BandText, Page } from '../model';
import { getPage, viewportOf } from '../pdf';
import { newId } from '../state';
import { clamp, median, newCanvas } from '../util';
import { addAsset, BAND_K as K } from './draw';
import { paragraphsOf, readLines, type Paragraph } from './lines';
import { textW, wrapBlock } from './measure';
import { edgeFrom, hasInk, paintPage, readPixels, type Pixels } from './pixels';

// PDFのページを、上から順の「帯」に分ける。帯は、段落や表ごとに横に切った絵と、その上の直せる文字

type Band = { b: BandBlock; top: number; bottom: number };
export type Analysis = { W: number; H: number; bands: Band[]; left: number; right: number }; // left と right は、文字のある範囲

export async function analyzePage(item: Page): Promise<Analysis> {
  const page = await getPage(item);
  const { width: W, height: H } = viewportOf(page, item, 1);
  const full = await paintPage(page, item, false), bare = await paintPage(page, item, true); // ページの絵と、文字を抜いた下地
  const px = readPixels(full), bx = readPixels(bare);
  const lines = item.docId ? await readLines(item, px, bx) : [];
  bx.save();
  const left = lines.length ? Math.min(...lines.map((l) => l.x1)) : W * 0.1;
  const right = lines.length ? Math.max(...lines.map((l) => l.x2)) : W * 0.9;
  const groups = paragraphsOf(lines, bx);

  const crop = (ctx: CanvasRenderingContext2D, top: number, h: number) => {
    const c = newCanvas(Math.max(1, Math.round(W * K)), Math.max(1, Math.round(h * K)));
    c.getContext('2d')!.drawImage(ctx.canvas, 0, Math.round(top * K), c.width, c.height, 0, 0, c.width, c.height);
    return addAsset(c);
  };
  const bands = spansOf(groups, px, H).map(([top, bottom]): Band => {
    const b: BandBlock = { id: newId('b'), type: 'band', x: 0, w: W, h: bottom - top, gap: 0, texts: [], src: '', bg: '' };
    const inside = groups.filter((g) => (g.y1 + g.y2) / 2 >= top && (g.y1 + g.y2) / 2 < bottom);
    b.texts = inside.map((g) => textOf(g, top, left, right, bx));
    fitSide(b.texts);
    b.texts.forEach((t, i) => { t.cut = cutBelow(b, t, inside[i].y2 - top, top, bx); });
    if (b.texts.length === 1 && !hasPicture(bx, top, bottom)) b.plain = true;
    b.src = crop(full, top, b.h);
    b.bg = b.texts.length ? crop(bare, top, b.h) : b.src;
    return { b, top, bottom };
  });
  return { W, H, bands, left, right };
}

// 何かが描かれている高さの範囲。段落の範囲と合わせて、2pt より近いものはつなげる
function spansOf(groups: Paragraph[], px: Pixels, H: number) {
  const found = groups.map((g) => [g.y1, g.y2]);
  for (let y = 0; y < px.height; y++) if (hasInk(px, y, 2)) found.push([y / K, (y + 1) / K]);
  const spans: number[][] = [];
  for (const [a, b] of found.sort((p, q) => p[0] - q[0])) {
    const last = spans.at(-1);
    if (last && a < last[1] + 2) last[1] = Math.max(last[1], b);
    else spans.push([a, b]);
  }
  // 上と下に少し余白をつける
  spans.forEach((s, i) => {
    const up = i ? (s[0] - spans[i - 1][1]) / 2 : s[0];
    const down = i < spans.length - 1 ? (spans[i + 1][0] - s[1]) / 2 : H - s[1];
    s[0] = Math.max(0, s[0] - Math.min(1.5, up));
    s[1] = Math.min(H, s[1] + Math.min(1.5, down));
  });
  return spans;
}

// 段落を、帯（上の端が top）の中の文字にする。left と right は、本文の幅
function textOf(g: Paragraph, top: number, left: number, right: number, bx: Pixels): BandText {
  const { lines } = g, [first] = lines;
  const size = median(lines.map((l) => l.size));
  const pitch = lines.length > 1 ? median(lines.slice(1).map((l, i) => l.base - lines[i].base)) : 0;
  const lh = pitch ? clamp(pitch / size, 1.05, 2.6) : 1.5;
  const mid = first.base - size * 0.35; // 1行目の真ん中
  // マスの左右の端（なければ本文の幅）
  const cellL = edgeFrom(bx, g.x1 - 1.2, mid, -1), cellR = edgeFrom(bx, g.x2 + 1.2, mid, 1);
  const L = cellL ?? Math.min(left, g.x1), R = cellR ?? Math.max(right, g.x2);
  const inCell = cellL != null;

  // 行の終わりが早い・右寄せや中央寄せ・箇条書き・字下げのところは改行にする
  const end = R - (inCell ? g.x1 - L : 0);
  const text = lines.slice(1).reduce((s, l, i) => {
    const above = lines[i], str = l.str.trim();
    if (above.x1 - L > size * 2.5 || above.x2 < end - above.size * 1.5 || LIST_RE.test(str) || l.x1 > g.x1 + l.size * 0.8) return `${s}\n${str}`;
    const words = /[A-Za-z0-9,.;:!?)'"]$/.test(s) && /^[A-Za-z0-9("']/.test(str);
    return words ? `${s} ${str}` : s + str;
  }, first.str.trim());

  const t: BandText = {
    id: newId('t'), text, orig: text, size: Math.round(size * 10) / 10, font: first.font, bold: first.bold, color: first.color, lh, align: 'left', x: g.x1, w: 0,
    y0: mid - top - (lh * size) / 2, n0: 1, boxes: lines.map((l) => ({ x: l.x1 - 1, y: l.y1 - top - 0.5, w: l.x2 - l.x1 + 2, h: l.y2 - l.y1 + 1 })),
  };
  const pad = clamp((g.x1 - L) * 0.8, 1.5, 4), wide = R - L;
  // 字間をあけた見出しは右に少し余白が残るので、中央寄せの見分けは文字の大きさに合わせてゆるめる
  const centered = lines.every((l) => Math.abs((l.x1 + l.x2) / 2 - (L + R) / 2) < Math.max(3, size * 0.8)) && g.x1 - L > size * 1.5;
  const toRight = lines.every((l) => Math.abs(l.x2 - g.x2) < 2) && R - g.x2 < (inCell ? 8 : 3) && g.x1 - L > wide * 0.4;
  if (centered) Object.assign(t, { align: 'center', x: L + pad, w: wide - pad * 2 });
  else if (toRight) Object.assign(t, { align: 'right', x: L + pad, w: g.x2 - (L + pad) });
  else t.w = R - pad - g.x1;
  // 元の行が折り返さないだけの幅は、とっておく
  const need = Math.max(...lines.map((l) => textW(t, l.str.trim()))) + 1;
  if (t.w < need) {
    if (centered) t.x = (g.x1 + g.x2) / 2 - need / 2;
    else if (toRight) t.x = g.x2 - need;
    t.w = need;
  }
  if (lines.length > 1 && first.x1 > g.x1 + size * 0.6 && /^[^\x00-\x7f]/.test(text)) t.text = t.orig = `　${text}`;
  t.n0 = wrapBlock(t).length;
  return t;
}
// 横に並ぶ文字どうしは、枠が重ならないように、右の文字の手前までにする
function fitSide(texts: BandText[]) {
  for (const t of texts) {
    const next = Math.min(...texts.filter((o) => o !== t && o.x > t.x + 1 && Math.abs(o.y0 - t.y0) < t.size).map((o) => o.x));
    if (next === Infinity) continue;
    t.w = Math.max(textW(t, t.text.split('\n')[0]) + 1, Math.min(t.w, next - 4 - t.x));
    t.n0 = wrapBlock(t).length;
  }
}
// 文字が増えたときに下地を伸ばす高さ。文字の下の端（bottom）から下の文字までのあいだで、いちばん何も描かれていない所
function cutBelow(b: BandBlock, t: BandText, bottom: number, top: number, { data, at, width }: Pixels) {
  const below = b.texts.filter((o) => o !== t && o.boxes[0].y > bottom - 0.5 && o.x < t.x + t.w && o.x + o.w > t.x).map((o) => o.boxes[0].y);
  const lim = Math.min(b.h - 0.3, ...below);
  let best = Infinity, cut = bottom;
  for (let y = Math.ceil((top + bottom) * K); y < Math.floor((top + lim) * K); y++) {
    let n = 0;
    for (let x = 0; x < width; x++) if (data[at(x, y)] < 245 || data[at(x, y) + 2] < 245) n++;
    if (n < best) {
      best = n;
      cut = y / K - top;
    }
  }
  return Math.max(bottom, cut);
}
// 文字のほかに、線や絵があるか。なければふつうの段落なので、直したらページをまたいで流せる
function hasPicture(bx: Pixels, top: number, bottom: number) {
  let n = 0;
  for (let y = bx.y(top); y < bx.y(bottom) && n < 3; y++) if (hasInk(bx, y, 1)) n++;
  return n >= 3;
}
