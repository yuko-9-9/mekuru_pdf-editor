import type * as pdfjs from 'pdfjs-dist';
import { LIST_RE } from '../../lists';
import type { SourcePage } from '../model';
import { sourcePage, viewportOf } from '../pdf';
import { pageLines, type PdfLine } from '../pdfText';
import { clamp, median } from '../util';
import { BAND_K as K } from './draw';
import { hasBorder, hasRule, type Pixels } from './pixels';

// PDFの文字の行の、色と太さをページの絵から調べて、段落にまとめる

type StyledLine = PdfLine & { color: string; bold: boolean };
export type Paragraph = { lines: StyledLine[]; x1: number; x2: number; y1: number; y2: number };

// 上から順の行。full はページの絵、bare は文字を抜いた下地（文字が残っていたら消す）
export async function readLines(item: SourcePage, full: Pixels, bare: Pixels) {
  const page = await sourcePage(item);
  const lines = (await pageLines(page, viewportOf(page, item, 1))).map((l) => {
    const line = { ...l, ...styleOf(page, l), color: colorOf(l, full), stem: stemOf(l, full) };
    wipe(l, full, bare);
    takeDot(line, bare);
    return line;
  });
  // 書体の名前で太さがわからない行は、線の太さがほかの行よりはっきり太いときだけ、太字とみなす
  const stems = lines.map((r) => r.stem).filter((n) => n > 0).sort((p, q) => p - q);
  const thin = stems[Math.floor(stems.length / 4)];
  if (stems.length >= 3) for (const r of lines) if (!r.named && r.stem > thin * 1.3) r.bold = true;
  return joinSpaced(lines, bare);
}

// 書体の名前から、種類と太さを決める。named は、名前で太さがわかったか
function styleOf(page: pdfjs.PDFPageProxy, l: PdfLine) {
  let name = '';
  try {
    name = page.commonObjs.get(l.fontName)?.name || '';
  } catch { /* 読み込まれていない書体 */ }
  const bold = /bold|black|heavy|semibold|demi|w[6-9]\b/i.test(name);
  const font = /mincho|serif|明朝|times|georgia|garamond/i.test(name) && !/sans/i.test(name) ? 'serif' as const
    : /gothic|sans|ゴシック|arial|helvetica|meiryo|kaku|yugoth|noto ?sans/i.test(name) ? 'sans' as const : l.font;
  return { font, bold, named: bold || /regular|light|thin|book|medium|normal|roman|w[1-5]\b/i.test(name) };
}
// 行の中でいちばん濃い点の色
function colorOf(l: PdfLine, px: Pixels) {
  let best = -1, from = 0;
  for (let y = px.y(l.y1); y < px.y(l.y2); y++) {
    for (let x = px.x(l.x1); x < px.x(l.x2); x++) {
      const depth = px.depth(x, y);
      if (depth > best) { best = depth; from = px.at(x, y); }
    }
  }
  if (best < 0 || best > 600) return '#000000';
  return `#${[...px.data.slice(from, from + 3)].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}
// 行の範囲（点の番号）
const areaOf = (l: PdfLine, px: Pixels) => ({ x1: px.x(l.x1 - 0.5), x2: px.x(l.x2 + 0.5), y1: px.y(l.y1), y2: px.y(l.y2) });
// 線の太さ。横に続く濃い点の長さの中央値（縦の線の太さにあたる）を、文字の大きさで割る
function stemOf(l: PdfLine, px: Pixels) {
  const { x1, x2, y1, y2 } = areaOf(l, px), runs: number[] = [];
  for (let y = y1; y < y2; y++) {
    let n = 0, peak = 0;
    for (let x = x1; x <= x2; x++) {
      const c = x < x2 ? px.depth(x, y) / 765 : 0;
      if (c > 0.08) {
        n += c;
        peak = Math.max(peak, c);
      } else if (n) {
        if (peak > 0.5) runs.push(n / peak);
        n = peak = 0;
      }
    }
  }
  return runs.length > 30 ? median(runs) / (l.size * K) : 0;
}
// 文字が図形で描かれているPDFでは、下地にも文字が残る。残っていたら、まわりの色で塗りつぶす
function wipe(l: PdfLine, full: Pixels, bare: Pixels) {
  const { x1, x2, y1, y2 } = areaOf(l, full);
  let all = 0, rest = 0;
  for (let y = y1; y < y2; y++) {
    for (let x = x1; x < x2; x++) {
      if (!full.under(x, y, 200)) continue;
      all++;
      if (bare.under(x, y, 200)) rest++;
    }
  }
  if (all <= 20 || rest <= all * 0.6) return;
  const around: number[] = [];
  for (let x = x1; x < x2; x += 2) for (const y of [y1 - 2, y2 + 1]) around.push(bare.at(x, clamp(y, 0, bare.height - 1)));
  bare.fill(x1, y1, x2, y2, [0, 1, 2].map((i) => median(around.map((p) => bare.data[p + i]))));
}
// 行のすぐ左にある小さな点（図形で描かれた箇条書きの「・」）は、文字の「•」にして、下地から消す
function takeDot(l: StyledLine, bare: Pixels) {
  if (LIST_RE.test(l.str)) return;
  const { y1, y2 } = areaOf(l, bare), x1 = bare.x(l.x1 - l.size * 1.6), x2 = bare.x(l.x1 - l.size * 0.1);
  let left = Infinity, right = -1, top = Infinity, bottom = -1;
  for (let y = y1; y < y2; y++) {
    for (let x = x1; x < x2; x++) {
      if (!bare.under(x, y, 200)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  const w = (right - left + 1) / K / l.size, h = (bottom - top + 1) / K / l.size;
  if (right < 0 || Math.max(w, h) >= 0.6 || Math.min(w, h) <= 0.1 || Math.abs(w - h) >= 0.25) return;
  bare.fill(left - 2, top - 2, right + 3, bottom + 3, [255, 255, 255]);
  l.str = `• ${l.str}`;
  l.x1 = left / K;
}

const sortLines = (lines: StyledLine[]) => lines.sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1);
// 字と字の間をあけた見出し（「履　歴　書」など）は、ばらばらに取れるので1行にまとめる。
// 間に罫線があるもの（表の隣のマス）や、長い行どうし（段組み）はまとめない
function joinSpaced(lines: StyledLine[], bare: Pixels) {
  const short = (l: StyledLine) => l.str.replace(/\s/g, '').length <= 4;
  sortLines(lines);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    for (let j = i + 1; j < lines.length && lines[j].y1 <= l.y2; j++) {
      const r = lines[j], gap = r.x1 - l.x2;
      if (Math.abs(r.base - l.base) > l.size * 0.2 || Math.abs(r.size - l.size) > l.size * 0.1 || l.bold !== r.bold) continue;
      if (gap <= 0 || gap > l.size * 5 || !(short(l) || short(r))) continue;
      if (lines.some((o) => o !== l && o !== r && Math.abs(o.base - l.base) < l.size * 0.3 && o.x1 > l.x2 && o.x1 < r.x1)) continue;
      if (hasBorder(bare, l.x2 + 0.5, r.x1 - 0.5, l.y1, l.y2)) continue;
      l.str += '　'.repeat(Math.max(1, Math.round(gap / l.size))) + r.str;
      l.x2 = r.x2;
      l.y1 = Math.min(l.y1, r.y1);
      l.y2 = Math.max(l.y2, r.y2);
      lines.splice(j, 1);
      j = i;
    }
  }
  return sortLines(lines);
}

const colorGap = (a: string, b: string) => [1, 3, 5].reduce((n, i) => n + Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)), 0);
// 書式がそろっていて、横に重なり、間が近い行を、1つの段落にまとめる
export function paragraphsOf(lines: StyledLine[], bare: Pixels) {
  const out: Paragraph[] = [];
  for (const l of lines) {
    const g = out.findLast(({ lines: above, x1, x2 }) => {
      const last = above[above.length - 1];
      return l.font === last.font && l.bold === last.bold
        && Math.abs(l.size - last.size) <= last.size * 0.12 && colorGap(l.color, last.color) < 90
        && l.y1 - last.y2 < last.size * 0.9 && l.y1 >= last.y1 + last.size * 0.5
        && l.x1 < x2 - 1 && l.x2 > x1 + 1
        && !hasRule(bare, last.y2, l.y1, Math.max(l.x1, x1), Math.min(l.x2, x2));
    });
    if (!g) {
      out.push({ lines: [l], x1: l.x1, x2: l.x2, y1: l.y1, y2: l.y2 });
      continue;
    }
    g.lines.push(l);
    g.x1 = Math.min(g.x1, l.x1);
    g.x2 = Math.max(g.x2, l.x2);
    g.y2 = Math.max(g.y2, l.y2);
  }
  return out;
}
