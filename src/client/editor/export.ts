import { BlendMode, degrees, LineCapStyle, PDFDocument, rgb, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import { arrowHead, isBox, type Ann, type Point } from '../annotations';
import { FONTS, LINE_H, TEXT_FONT } from '../fonts';
import { BAND_K, drawBand, drawLines, isBand } from './flow/draw';
import { flowLayout, placements } from './flow/layout';
import { bandLayout, edited } from './flow/measure';
import type { Flow } from './model';
import { byDoc } from './pdf';
import { pageNoText } from './screen';
import { flowOf, S } from './state';
import { newCanvas } from './util';

// PDFを作る。indices は、入れるページ（0から）
export async function buildPdf(indices: number[]) {
  const out = await PDFDocument.create();
  const pics = pictures(out);
  for (const [n, i] of indices.entries()) {
    const item = S.pages[i], f = flowOf(item);
    const page = out.addPage(item.blank ? [item.blank.w, item.blank.h] : (await out.copyPages(byDoc(item.docId)!.lib, [item.num - 1]))[0]);
    const R = (((page.getRotation().angle + item.rot) % 360) + 360) % 360;
    page.setRotation(degrees(R));
    if (f && item.flowOf) await drawFlow(page, pics, f, item.part);
    const paper = paperOf(page, R);
    for (const a of item.anns) await drawAnn(paper, pics, a);
    if (S.pageNo) {
      const t = await pics.text(pageNoText(n, indices.length), 10, '#555555');
      paper.image(t.img, 0.5 - t.w / 2 / paper.W, (paper.H - 22 - t.h / 2) / paper.H, t.w, t.h);
    }
  }
  // Blob に渡せる形にする
  return new Blob([(await out.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

// 画像をPDFに入れる。同じものは1回だけにする
type Pictures = ReturnType<typeof pictures>;
function pictures(out: PDFDocument) {
  const images = new Map<string, Promise<PDFImage>>(), texts = new Map<string, ReturnType<typeof drawText>>();
  async function read(src: string) {
    const png = src.startsWith('data:image/png');
    if (!png && !/^data:image\/jpe?g/.test(src)) throw new Error('対応していない画像です');
    const bytes = await (await fetch(src)).arrayBuffer();
    return png ? out.embedPng(bytes) : out.embedJpg(bytes);
  }
  async function canvas(c: HTMLCanvasElement) {
    const png = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
    if (!png) throw new Error('絵が大きすぎて作れませんでした');
    return out.embedPng(await png.arrayBuffer());
  }
  // 標準のフォントでは日本語が出せないので、文字は4倍の細かさの絵にする。halo は、白いふちどり
  async function drawText(text: string, size: number, color: string, halo: boolean, family: string) {
    const k = 4, px = size * k, font = `${px}px ${family}`, lines = text.split('\n'), pad = halo ? px * 0.15 : 0;
    const ruler = newCanvas(1, 1).getContext('2d')!;
    ruler.font = font;
    const c = newCanvas(Math.ceil(Math.max(1, ...lines.map((l) => ruler.measureText(l).width)) + pad * 2), Math.ceil(lines.length * px * LINE_H));
    const ctx = c.getContext('2d')!;
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = px * 0.2;
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = color;
    lines.forEach((line, i) => {
      const y = (i + 0.5) * px * LINE_H;
      if (halo) ctx.strokeText(line, pad, y);
      ctx.fillText(line, pad, y);
    });
    return { img: await canvas(c), w: c.width / k, h: c.height / k, pad: pad / k };
  }
  return {
    canvas,
    image(src: string) {
      let img = images.get(src);
      if (!img) images.set(src, (img = read(src)));
      return img;
    },
    text(text: string, size: number, color: string, halo = false, family = TEXT_FONT) {
      const key = JSON.stringify([text, size, color, halo, family]);
      let t = texts.get(key);
      if (!t) texts.set(key, (t = drawText(text, size, color, halo, family)));
      return t;
    },
  };
}

// 編集モードのページ。直していない帯と画像はそのまま置き、直した所は細かい絵にして置く
async function drawFlow(page: PDFPage, pics: Pictures, f: Flow, part: number) {
  for (const fr of flowLayout(f)[part] ?? []) {
    const { b, y, h } = fr;
    const put = async (c: HTMLCanvasElement, x: number, k: number) => page.drawImage(await pics.canvas(c), { x, y: f.H - y - h, width: c.width / k, height: c.height / k });
    if (fr.lines) {
      const { t } = fr, k = 4;
      if (!t.text.trim()) continue;
      const c = newCanvas(Math.ceil((t.w + 24) * k), Math.ceil(h * k)), ctx = c.getContext('2d')!; // 右に、はみ出してもよい余白をつける
      ctx.scale(k, k);
      ctx.translate(-t.x, -y);
      drawLines(ctx, placements(fr)[0], 1);
      await put(c, t.x, k);
    } else if (isBand(fr) && (fr.c0 != null || fr.b.texts.some(edited) || bandLayout(fr.b).cuts.length)) {
      const c = newCanvas(Math.ceil(b.w * BAND_K), Math.ceil(h * BAND_K));
      await drawBand(c.getContext('2d')!, { ...fr, y: 0 }, BAND_K);
      await put(c, b.x, BAND_K);
    } else {
      page.drawImage(await pics.image(S.assets[fr.b.src]), { x: b.x, y: f.H - y - h, width: b.w, height: h });
    }
  }
}

// ページに、見ている向き（右に R 度）のまま描く。場所はページの左上から 0〜1、W と H はその向きでの大きさ（pt）
type Paper = ReturnType<typeof paperOf>;
function paperOf(page: PDFPage, R: number) {
  const { x, y, width: w, height: h } = page.getCropBox();
  const [W, H] = R % 180 ? [h, w] : [w, h];
  // 回す前のPDFの座標（左下から）に直す
  const at = ([u, v]: Point): Point => {
    if (R === 90) return [x + v * w, y + u * h];
    if (R === 180) return [x + (1 - u) * w, y + v * h];
    if (R === 270) return [x + (1 - v) * w, y + (1 - u) * h];
    return [x + u * w, y + (1 - v) * h];
  };
  return {
    page, W, H, at,
    line(from: Point, to: Point, color: RGB, thickness: number) {
      const [p, q] = [at(from), at(to)];
      page.drawLine({ start: { x: p[0], y: p[1] }, end: { x: q[0], y: q[1] }, thickness, color, lineCap: LineCapStyle.Round });
    },
    // 左上が (u, v) の画像。iw と ih は pt
    image(img: PDFImage, u: number, v: number, iw: number, ih: number) {
      const [left, bottom] = at([u, v + ih / H]);
      page.drawImage(img, { x: left, y: bottom, width: iw, height: ih, rotate: degrees(R) });
    },
  };
}
const colorOf = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
async function drawAnn({ page, W, H, at, line, image }: Paper, pics: Pictures, a: Ann) {
  const hex = a.color || '#000000', color = colorOf(hex), width = ('width' in a && a.width) || 3;
  if (isBox(a)) {
    const [x1, y1] = at([a.x, a.y]), [x2, y2] = at([a.x + a.w, a.y + a.h]);
    const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
    if (a.type === 'image') image(await pics.image(a.src!), a.x, a.y, a.w * W, a.h * H);
    else if (a.type === 'hi') page.drawRectangle({ ...box, color, opacity: 0.45, blendMode: BlendMode.Multiply });
    else if (a.type === 'white') page.drawRectangle({ ...box, color: rgb(1, 1, 1) });
    else if (a.type === 'rect') page.drawRectangle({ ...box, borderColor: color, borderWidth: width });
    else page.drawEllipse({ x: box.x + box.width / 2, y: box.y + box.height / 2, xScale: box.width / 2, yScale: box.height / 2, borderColor: color, borderWidth: width });
  } else if (a.type === 'arrow') {
    // 矢じりは、見ている向きの pt で形を決める
    const heads = arrowHead(a.x1 * W, a.y1 * H, a.x2 * W, a.y2 * H, 6 + width * 2);
    line([a.x1, a.y1], [a.x2, a.y2], color, width);
    for (const [x, y] of heads) line([x / W, y / H], [a.x2, a.y2], color, width);
  } else if (a.type === 'ink') {
    a.points.slice(1).forEach((p, i) => line(a.points[i], p, color, width));
  } else if (a.type === 'note') {
    const [x, y] = at([a.x, a.y]);
    page.drawCircle({ x, y, size: 9, color, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 1 });
    const t = await pics.text(a.text, 12, '#111111', true);
    image(t.img, a.x + (14 - t.pad) / W, a.y - (0.5 * LINE_H * 12) / H, t.w, t.h);
  } else {
    const t = await pics.text(a.text, a.size || 16, hex, false, FONTS[a.font ?? 'sans']);
    image(t.img, a.x, a.y, t.w, t.h);
  }
}
