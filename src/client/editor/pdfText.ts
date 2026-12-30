import * as pdfjs from 'pdfjs-dist';
import type { TextLine } from '../annotations';
import type { Font } from '../fonts';
import type { Page } from './model';
import { sourcePage, viewportOf } from './pdf';

// PDFにもともとある、横書きの文字の1行。場所は、見ている向きのページの左上から。base は文字の下の線の高さ
export type PdfLine = { x1: number; y1: number; x2: number; y2: number; base: number; str: string; size: number; font: Font; fontName: string };

export async function pageLines(page: pdfjs.PDFPageProxy, view: pdfjs.PageViewport) {
  const { items, styles } = await page.getTextContent();
  const runs: (PdfLine & { space: boolean })[] = []; // space は、後ろに空白があること
  for (const it of items) {
    if (!('str' in it)) continue;
    // 空白だけの断片は捨てるが、あったことは覚えておく（「1. 目的」の空白が消えないように）
    if (!it.str.trim()) {
      if (it.str && runs.length) runs[runs.length - 1].space = true;
      continue;
    }
    // 画面で見て、横書きになっている文字だけ
    const [a, b, c, d, x, base] = pdfjs.Util.transform(view.transform, it.transform);
    if (!(a > 0) || Math.abs(b) > 0.02 * a || Math.abs(c) > 0.02 * a) continue;
    const size = Math.abs(d) || it.height;
    if (!size) continue;
    runs.push({
      x1: x, x2: x + it.width, y1: base - size * 0.88, y2: base + size * 0.22, base, size,
      str: it.str.replace(/\u2027/g, '・'), // pdf.js は、日本語の「・」を「‧」で返すことがある
      font: fontOf(`${styles[it.fontName]?.fontFamily ?? ''} ${it.fontName}`.toLowerCase(), it.str), fontName: it.fontName, space: false,
    });
  }
  // 同じ高さに並んでいて間が近い断片は、1行にまとめる
  runs.sort((p, q) => (Math.abs(p.y1 - q.y1) > p.size * 0.3 ? p.y1 - q.y1 : p.x1 - q.x1));
  const lines: typeof runs = [];
  for (const r of runs) {
    const last = lines.at(-1), gap = last ? r.x1 - last.x2 : 0;
    if (!last || Math.abs(last.y1 - r.y1) >= r.size * 0.3 || gap >= r.size * 1.2 || r.x1 < last.x1) {
      lines.push(r);
      continue;
    }
    const apart = (gap > r.size * 0.25 || last.space) && !/\s$/.test(last.str) && gap > -r.size * 0.1;
    last.str += (apart ? ' ' : '') + r.str;
    last.space = r.space;
    last.x2 = Math.max(last.x2, r.x2);
    last.y1 = Math.min(last.y1, r.y1);
    last.y2 = Math.max(last.y2, r.y2);
    last.size = Math.max(last.size, r.size);
  }
  return lines;
}
function fontOf(name: string, str: string): Font {
  if (/mono|courier/.test(name)) {
    // 日本語の書体は「monospace」と返ることがあるので、等幅とみなさない
    if (!/[\u3000-\u9fff\uff00-\uffef]/.test(str)) return 'mono';
    return /mincho|明朝|serif/.test(name) ? 'serif' : 'sans';
  }
  return /serif|mincho|times|roman|明朝/.test(name) && !/sans/.test(name) ? 'serif' : 'sans';
}

// いま見ているページの行。場所は書き込みと同じ、ページの中での割合。W と H はページの大きさ（pt）
type PageLine = TextLine & { size: number; font: Font; W: number; H: number };
const cache = new Map<string, PageLine[]>();
export async function textLines(item: Page | undefined) {
  if (!item?.docId) return [];
  const key = `${item.key}:${item.rot}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const page = await sourcePage(item);
  const view = viewportOf(page, item, 1), { width: W, height: H } = view;
  const lines = (await pageLines(page, view)).map((l): PageLine => ({
    u: l.x1 / W, v: l.y1 / H, w: (l.x2 - l.x1) / W, h: (l.y2 - l.y1) / H,
    str: l.str, size: Math.round(l.size * 10) / 10, font: l.font, W, H,
  }));
  cache.set(key, lines);
  return lines;
}
