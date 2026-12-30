import type { BandBlock, Block, Flow, Frag, ImageBlock, Line, Sheet, Text, TextBlock } from '../model';
import { median } from '../util';
import { bandLayout, edited, wrapBlock } from './measure';

// ブロックをページに流し込んで、どのページのどこに来るかを決める。単位は pt

// 直せる文字と、それが入っているブロック（ふつうの段落なら、そのブロック自身）
export type Unit = { t: Text; blk: TextBlock | BandBlock };
export const textUnits = (f: Flow) => f.blocks.flatMap((b): Unit[] => (b.type === 'text' ? [{ t: b, blk: b }] : b.type === 'band' ? b.texts.map((t) => ({ t, blk: b })) : []));
export const findText = (f: Flow, id: string) => textUnits(f).find((u) => u.t.id === id) || null;

// 切れ端（ページの中の1ブロック分）に入っている文字の位置。lines の from から to までが見えている
export type Placement = { t: Text; top: number; lines: Line[]; from: number; to: number };
export function placements(fr: Frag): Placement[] {
  if (fr.lines) return [{ t: fr.t, top: fr.y, lines: fr.lines, from: fr.from, to: fr.to }];
  if (fr.b.type === 'img') return [];
  const { sh } = bandLayout(fr.b), { c0, c1 } = fr;
  return fr.b.texts.map((t) => ({ t, y: t.y0 + sh[t.id] }))
    // ページをまたいで分かれた表は、この切れ端に入っている文字だけ
    .filter(({ y }) => c0 == null || (y >= c0 - 0.5 && y < c1! - 0.5))
    .map(({ t, y }) => {
      const lines = wrapBlock(t);
      return { t, top: fr.y - (c0 || 0) + y, lines, from: 0, to: lines.length };
    });
}

// 切れ端が、ブロックの始まりか（前のページからの続きではないか）
export const starts = (fr: Frag) => (fr.lines ? !fr.from : !fr.c0);
// ブロックが何ページ目から始まって、何ページ目で終わるか（0から）
export const partOf = (parts: Sheet[], b: Block) => parts.findIndex((p) => p.some((fr) => fr.b === b));
export const lastPartOf = (parts: Sheet[], b: Block) => parts.findLastIndex((p) => p.some((fr) => fr.b === b));

// 本文の文字の大きさ。文字数で重みをつけた中央値（表のマスのような短い文字がたくさんあっても、長い本文の大きさを選ぶ）
export function bodySize(f: Flow) {
  const xs = textUnits(f).map((u) => u.t).filter((t) => !t.level || t.level === 'p')
    .map((t) => [t.size, Math.max(1, t.text.replace(/\s/g, '').length)]).sort((a, b) => a[0] - b[0]);
  if (!xs.length) return 10.5;
  const half = xs.reduce((n, x) => n + x[1], 0) / 2;
  let acc = 0;
  for (const [size, n] of xs) if ((acc += n) >= half) return size;
  return xs[xs.length - 1][0];
}

// ページの頭のブロックは breakBefore（ページの区切り）と lead（頭の余白）を持つ。どのページも自分の中身を持っていて、
// ほかのページで足しても抜いても動かない。中身が1ページに入りきらなくなったら、間隔と下の余白を詰めて収め、
// それでも入らない分だけを次のページの頭へ送る
const MIN_GAP = 0.4; // 間隔は、元の4割まで詰めてよい
const MIN_BOTTOM = 36; // 下の余白は、ここまで詰めてよい（pt。ページ番号の入る分は残す）
// ブロックの大きさ。t は、行ごとに分けて流し込む文字（なければ、ひとかたまりで置く）。up と tail は、文字の上と下のあき
type Size = { b: TextBlock | BandBlock; t: Text; lines: Line[]; lh: number; h: number; up: number; tail: number }
  | { b: BandBlock | ImageBlock; t?: undefined; h: number; up: number; tail: number };
function sizeOf(b: Block): Size {
  const inLines = (t: Text) => {
    const lines = wrapBlock(t), lh = t.size * t.lh;
    return { t, lines, lh, h: lines.length * lh };
  };
  if (b.type === 'text') return { b, ...inLines(b), up: 0, tail: 0 };
  if (b.type === 'img') return { b, h: b.h, up: 0, tail: 0 };
  const [t] = b.texts;
  if (!b.plain || !t || !edited(t)) return { b, h: bandLayout(b).h, up: 0, tail: 0 };
  // ふつうの段落の帯で文字を直したら、長くなったときに次のページへ続くように、文字として流し込む
  const z = inLines(t);
  return { b, ...z, up: Math.max(0, t.y0), tail: Math.max(0, b.h - t.y0 - t.n0 * z.lh) };
}
// ブロックの頭の高さ。段落なら1行、表なら1行目
function headH(b: Block) {
  if (b.type === 'text') return b.size * b.lh;
  if (b.type === 'img') return b.h;
  const L = bandLayout(b);
  return L.splits.find((v) => v > 1) ?? L.h;
}
const newSheet = (): Sheet => Object.assign([], { tight: 0 });

// plain は、詰めずに並べる。old は、前の版の区切り方（pg = 何ページ目の頭か）で、詰めずに並べる
export function flowLayout(f: Flow, { plain = false, old = false } = {}): Sheet[] {
  const bs = f.blocks;
  const bottom = f.H - f.m.b;
  const spare = Math.max(0, f.m.b - MIN_BOTTOM);
  const parts = [newSheet()];
  const page = () => parts[parts.length - 1];
  let y = f.m.t;
  let q = 0; // このページの詰め具合（0 = そのまま、1 = いちばん詰める）
  const low = () => bottom + spare * q;
  const gapOf = (b: Block, top = false) => ((top ? b.lead : b.gap) || 0) * (1 - (1 - MIN_GAP) * q);
  let n = 0;
  const rank = bs.map((b, i) => (i && b.breakBefore ? ++n : n));
  // このブロックの前でページを変えるか。前のページからあふれて、もうその番号のページに来ているときは、変えずに続ける
  const turns = (i: number) => bs[i].hardBreak || (bs[i].breakBefore && parts.length - 1 < (old ? bs[i].pg ?? Infinity : rank[i]));
  const sizes = new Map(bs.map((b) => [b, sizeOf(b)]));
  const size = (b: Block) => sizes.get(b)!;
  // 見出しは、次のブロックの頭と同じページに置く（ページの最後に見出しだけが残らないように）
  const body = bodySize(f);
  const isHead = (b: Block) => {
    const t = b.type === 'text' ? b : b.type === 'band' && b.texts.length === 1 ? b.texts[0] : null;
    if (!t || !t.text.trim()) return false;
    const r = t.size / body;
    const lv = t.level || (r > 1.07 || (t.bold && r > 0.99) ? 'h' : 'p');
    return lv !== 'p' && wrapBlock(t).length <= 2;
  };
  // ページの頭で、そのページをどれだけ詰めるかを決める。i 番目のブロック（分かれた続きなら残りの高さ rest）から
  // 次の区切りの手前までが収まるように詰める。いちばん詰めても入らないときは、残せるだけ残せるように詰める。
  // ただし、あふれる分が半ページより多いとき（長い文章を入れたときなど）は、詰めずにふつうに流す
  const squeeze = (i: number, rest?: number) => {
    q = 0;
    if (plain || old) return;
    const room = bottom - f.m.t;
    // 高さ h と間隔の合計 g を収めるのに要る詰め具合（1 を超えたら入らない）
    const need = (h: number, g: number) => { const over = h + g - room; return over <= 0.5 ? 0 : over / (g * (1 - MIN_GAP) + spare); };
    const at: { top: number; g: number; most: number }[] = []; // ブロックごとの、上の端の高さ・そこまでの間隔の合計・そこまで収めるのに要る詰め具合
    let h = 0, g = 0, most = 0, stay = i - 1, k = i;
    for (; k < bs.length && (k === i || !turns(k)); k++) {
      const z = size(bs[k]);
      const cont = k === i && rest != null;
      if (!cont) g += (k > i ? bs[k].gap : bs[k].lead) || 0;
      const top = h + (cont ? 0 : z.up), end = top + (cont ? rest : z.h);
      most = Math.max(most, need(end, g));
      at.push({ top, g, most });
      if (most <= 1) stay = k;
      h = end + z.tail;
    }
    if (stay === k - 1) { q = most; return; }
    if (stay < i || h + g * MIN_GAP - room - spare > room / 2) return;
    // 入りきらないのが表なら、行のあいだで分けて、残せる行まで残す（頭の1行だけは残さない）
    const next = bs[stay + 1], a = at[stay + 1 - i];
    if (next.type === 'band' && !size(next).t) {
      const row = bandLayout(next).splits.filter((v) => v > 1).slice(1).filter((v) => need(a.top + v, a.g) <= 1).pop();
      if (row != null) { q = Math.max(at[stay - i].most, need(a.top + row, a.g)); return; }
    }
    while (stay > i && isHead(bs[stay])) stay--;
    q = at[stay - i].most;
  };
  const newPage = (i: number, rest?: number) => { page().tight = q; parts.push(newSheet()); y = f.m.t; squeeze(i, rest); };
  if (bs.length) squeeze(0);
  bs.forEach((b, i) => {
    if (page().length && turns(i)) newPage(i);
    // ページの頭では前との間をあけず、そのページの頭の余白だけを使う
    let gap = gapOf(b, !page().length);
    const z = size(b);
    const next = bs[i + 1];
    if (page().length && next && !turns(i + 1) && isHead(b)) {
      const need = gap + z.up + z.h + z.tail + gapOf(next) + headH(next);
      if (y + need > low() + 0.5 && need - gap <= bottom - f.m.t) { newPage(i); gap = gapOf(b, true); }
    }
    if (!z.t) {
      const over = y + gap + z.h > low() + 0.5;
      if (z.b.type === 'img' || !over) {
        if (over && page().length) { newPage(i); gap = gapOf(b, true); }
        page().push({ b: z.b, y: y + gap, h: z.h });
        y += gap + z.h;
        return;
      }
      // 表などの帯が入りきらないときは、行と行のあいだで分けて、続きを次のページへ送る
      const { splits } = bandLayout(z.b);
      let c0 = 0;
      while (c0 < z.h - 0.01) {
        const room = low() - (y + gap);
        let c: number | null | undefined = null;
        if (z.h - c0 > room + 0.5) {
          c = splits.filter((v) => v > c0 + 1 && v - c0 <= room + 0.5).pop();
          // 表の頭の1行（見出しの行）だけがページの最後に残るときは、表ごと次のページへ送る
          if (c != null && c0 === 0 && page().length && c === splits.find((v) => v > 1)) c = null;
          if (c == null && page().length) { newPage(i, c0 ? z.h - c0 : undefined); gap = c0 ? 0 : gapOf(b, true); continue; }
        }
        const end = c ?? z.h;
        page().push(c0 || c != null ? { b: z.b, y: y + gap, h: end - c0, c0, c1: end } : { b: z.b, y: y + gap, h: z.h });
        y += gap + end - c0;
        c0 = end;
        if (c != null) { newPage(i, z.h - c0); gap = 0; }
      }
      return;
    }
    const { t, lines, lh } = z;
    gap += z.up;
    // 段落が今のページに少しだけ入りきらないときは、途中で切らずに丸ごと次のページへ送る
    if (page().length && y + gap + z.h > low() + 0.5 && z.h <= bottom - f.m.t) { newPage(i); gap = gapOf(b, true) + z.up; }
    let j = 0;
    while (j < lines.length) {
      const y0 = y + gap;
      let fit = Math.floor((low() - y0 + 0.5) / lh);
      if (fit <= 0 && page().length) { newPage(i, (lines.length - j) * lh); gap = 0; continue; }
      fit = Math.max(1, fit);
      const m = Math.min(fit, lines.length - j);
      page().push({ b: z.b, t, y: y0, h: m * lh, lines, from: j, to: j + m });
      y = y0 + m * lh;
      j += m;
      gap = 0;
      if (j < lines.length) newPage(i, (lines.length - j) * lh);
    }
    if (z.tail) y = Math.min(low(), y + z.tail);
  });
  page().tight = q;
  return parts;
}

// 前の版で保存したものは、いまのページの分かれ方のまま、ページごとの中身に分けておく
export function pinPages(f: Flow) {
  const first = f.blocks[0];
  if (first && first.lead == null) {
    first.lead = first.gap || 0;
    first.gap = f.blocks.length > 1 ? median(f.blocks.slice(1).map((b) => b.gap || 0)) : 0;
  }
  const heads = new Set(flowLayout(f, { old: true }).slice(1).map((p) => p.find(starts)?.b));
  for (const b of f.blocks) { b.breakBefore = heads.has(b); delete b.pg; }
  f.paged = true;
}
