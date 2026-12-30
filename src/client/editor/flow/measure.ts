import { FONTS } from '../../fonts';
import { LIST_RE } from '../../lists';
import type { BandBlock, BandText, Block, Line, Text } from '../model';
import { newCanvas } from '../util';

// 文字の幅を測って、折り返しと、ブロックの高さを決める。単位は pt

type Style = Pick<Text, 'bold' | 'font' | 'size'>;
export const blockFont = (t: Style, px: number) => `${t.bold ? 700 : 400} ${px}px ${FONTS[t.font]}`;

const ruler = newCanvas(1, 1).getContext('2d')!;
export function textW(t: Style, s: string) {
  ruler.font = blockFont(t, 100);
  return (ruler.measureText(s).width * t.size) / 100;
}

// 行の頭に来てはいけない文字（句読点・閉じかっこ・小さい文字など）
const NO_START = new Set([...'、。，．,.)）」』】〉》〕］｝!?！？・：；:;ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々']);
const TOKEN_RE = /[^\s　-ヿ㐀-鿿豈-﫿＀-￯]+\s*|\s+|[\s\S]/gu;

const wrapCache = new Map<string, Line[]>();
// 段落を幅に合わせて折り返す
export function wrapBlock(b: Text): Line[] {
  const key = `${blockFont(b, 100)}|${b.w}|${b.size}|${b.text}`;
  const hit = wrapCache.get(key);
  if (hit) return hit;
  if (wrapCache.size > 3000) wrapCache.clear();
  const width = (s: string) => textW(b, s);
  const out: Line[] = [];
  let offset = 0;
  for (const para of b.text.split('\n')) {
    let line = '', start = offset, pos = offset;
    // 箇条書き・番号付きの行は、2行目以降を記号のぶん字下げする
    const m = para.match(LIST_RE);
    const ind = m && para.length > m[0].length ? Math.min(b.w * 0.4, width(m[0])) : 0;
    const first = out.length;
    const lim = () => (out.length > first ? b.w - ind : b.w);
    const push = (o: Line) => out.push(out.length > first ? { ...o, ind } : o);
    for (const tok of para.match(TOKEN_RE) || []) {
      const fits = width(line + tok.trimEnd()) <= lim() + 0.01;
      if (!line || fits || NO_START.has(tok[0])) {
        if (!line && !fits && tok.length > 1 && tok.trim()) {
          // 1語で幅を超えるときは文字の途中で折る
          for (const ch of tok) {
            if (line && width(line + ch) > lim()) { push({ s: line, start }); start = pos; line = ''; }
            line += ch;
            pos += ch.length;
          }
          continue;
        }
        line += tok;
      } else if (!tok.trim()) {
        // 折り返しの位置の空白は次の行の頭に持ち越さない
        push({ s: line, start });
        line = '';
        start = pos + tok.length;
      } else {
        push({ s: line, start });
        line = tok;
        start = pos;
      }
      pos += tok.length;
    }
    push({ s: line, start });
    offset += para.length + 1;
  }
  wrapCache.set(key, out);
  return out;
}

// 1行の文字 s の、左の端
export const lineX = (b: Text, s: string, ind = 0) => (b.align === 'center' ? b.x + (b.w - textW(b, s)) / 2 : b.align === 'right' ? b.x + b.w - textW(b, s) : b.x + ind);

// 帯の高さと、文字が増えた分の伸ばし方。sh は文字ごとの下げる量、cuts は伸ばす高さ、splits はページをまたぐときに切ってよい高さ
export function bandLayout(b: BandBlock) {
  const rows: { ts: BandText[]; top: number; bot: number }[] = [];
  for (const t of [...b.texts].sort((p, q) => p.y0 - q.y0)) {
    const top = t.y0, bot = t.y0 + textH0(t);
    const r = rows.find((x) => top < x.bot - 0.5 && bot > x.top + 0.5);
    if (r) { r.ts.push(t); r.top = Math.min(r.top, top); r.bot = Math.max(r.bot, bot); }
    else rows.push({ ts: [t], top, bot });
  }
  rows.sort((p, q) => p.top - q.top);
  const sh: Record<string, number> = {}, cuts: { y: number; d: number }[] = [], splits: number[] = [];
  let off = 0, prevBot: number | null = null;
  for (const r of rows) {
    let d = 0, cut = 0;
    // 行と行のあいだ（伸ばしたあとの位置）は、ページをまたぐときに切ってよい場所
    if (prevBot != null && r.top + off > prevBot + 0.5) splits.push((prevBot + r.top + off) / 2);
    for (const t of r.ts) {
      sh[t.id] = off;
      d = Math.max(d, wrapBlock(t).length * t.size * t.lh - textH0(t));
      cut = Math.max(cut, t.cut ?? t.y0 + textH0(t));
    }
    if (d > 0.01) { cuts.push({ y: Math.min(cut, b.h - 0.3), d }); off += Math.max(0, d); }
    prevBot = r.bot + off;
  }
  cuts.sort((p, q) => p.y - q.y);
  return { sh, cuts, splits, h: b.h + off };
}

// 変換したときの文字の高さ。大きさを変えても、伸ばす量はここから測る
export const textH0 = (t: BandText) => t.h0 ?? t.n0 * t.size * t.lh;
export const edited = (t: Text) => t.text !== t.orig || !!t.restyled;
