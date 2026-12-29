import type { Level } from '../../flow';
import type { Block, Flow, Text } from '../model';
import { bodySize, findText, flowLayout, starts } from './layout';

// 文字とブロックの書式を調べる（変えるのは style.ts）

// 見出しの大きさ。その文書の本文の大きさの何倍か
export const LEVEL_SIZE: Record<Level, number> = { h1: 1.75, h2: 1.4, h3: 1.15, p: 1 };
export function levelOf(f: Flow, t: Text): Level {
  if (t.level) return t.level;
  const r = t.size / bodySize(f);
  return r > 1.55 ? 'h1' : r > 1.25 ? 'h2' : r > 1.07 || (t.bold && r > 0.99) ? 'h3' : 'p';
}
// 見出しの強さ（1が大見出し）。見出しでなければ Infinity
const RANK: Record<Level, number> = { h1: 1, h2: 2, h3: 3, p: Infinity };
export function blockRank(f: Flow, b: Block) {
  const t = b.type === 'text' ? b : b.type === 'band' && b.texts.length === 1 ? b.texts[0] : null;
  return t ? RANK[levelOf(f, t)] : Infinity;
}

// 左の余白をずらせる範囲（pt）。表のマスの中では、元の位置より左へは出さない
export function indentRange(f: Flow, t: Text) {
  const blk = findText(f, t.id)?.blk;
  const inCell = blk?.type === 'band' && !blk.plain;
  return [inCell ? 0 : Math.min(0, f.left - (t.x0 ?? t.x)), Math.max(0, (t.w0 ?? t.w) - t.size * 4)];
}

// ブロックの上との間隔。ページのいちばん上のブロックでは、そのページの頭の余白
export const gapKey = (f: Flow, b: Block) => (flowLayout(f).some(([fr]) => fr?.b === b && starts(fr)) ? 'lead' : 'gap');
