import { type BlockView, type EditingView, type FlowView, PAGE_GAP, type ToolsView } from '../../flow';
import { listOf } from '../../lists';
import type { BandBlock, Flow, Frag, Sheet } from '../model';
import { curItem, flowOf, S, sheetAt } from '../state';
import { isHolder } from './contents';
import { blockRank, gapKey, indentRange, levelOf } from './format';
import { cellOfText, emptyCells, gridOf } from './grid';
import { flowLayout, partOf, placements, starts, type Unit } from './layout';
import { markRects } from './marks';
import { bandLayout } from './measure';
import { selectedIds, selectedText } from './selection';

// 編集モードの層（components/FlowLayer と ParagraphEditor）に出すもの。pt を、画面の px に直して渡す

// 縦につないだページの中での、part ページ目の上の端（px）と、その逆
export const offY = (f: Flow, part: number) => (S.stack?.id === f.id ? S.stack.tops[part] ?? 0 : 0);
export const partAt = (y: number) => Math.max(0, S.stack!.tops.findLastIndex((t) => y >= t - PAGE_GAP / 2));

// redraw は、表の罫線を読み終わったときに呼ぶ
export function flowView(redraw: () => void): FlowView | null {
  const item = curItem(), f = flowOf(item);
  if (S.tool !== 'block' || !f || !item?.flowOf) return null;
  const z = S.zoom, left = f.left * z;
  const parts = flowLayout(f);
  const sel = new Set(selectedIds(f));
  const pages = (S.stack?.id === f.id ? [...parts.keys()] : [item.part]).map((part) => {
    const top = offY(f, part), frs = parts[part] ?? [];
    return {
      part, top,
      blocks: frs.filter((fr) => !isHolder(fr.b)).map((fr) => blockView(f, fr, part, sel, redraw)),
      adds: frs.filter((fr) => isHolder(fr.b) && fr.b !== S.editing?.blk).map((fr) => ({ after: fr.b.id as string | null, empty: true, left, top: top + fr.y * z })),
      anns: (sheetAt(f, part)?.anns ?? []).map((a) => ({ ...a })),
      marks: markRects(f, part).map(({ m, x, y, w, h, del }) => ({ id: m.id, left: (x - (del ? 2 : 0)) * z, top: top + y * z, width: (w + (del ? 4 : 0)) * z, height: h * z })),
    };
  });
  // 最後のページに空きがあれば、段落を足すボタンを出す
  const end = parts.length - 1, last = parts[end].at(-1);
  const y = last ? last.y + last.h + 8 : f.m.t;
  if (!S.editing && y + 20 < f.H && !(last && isHolder(last.b))) {
    pages.find((p) => p.part === end)?.adds.push({ after: last?.b.id ?? null, empty: !last, left, top: offY(f, end) + y * z });
  }
  return { width: f.W * z, height: f.H * z, zoom: z, pages, tools: toolsView(f, parts, sel) };
}

function blockView(f: Flow, fr: Frag, part: number, sel: Set<string>, redraw: () => void): BlockView {
  const { b } = fr, z = S.zoom;
  // 帯はページの幅いっぱいなので、枠は本文の幅に合わせて見せる
  const [x0, x1] = b.type === 'band' ? [Math.max(4, f.left - 8), Math.min(f.W - 4, f.right + 8)] : b.type === 'text' ? [b.x - 3, b.x + b.w + 3] : [b.x, b.x + b.w];
  const place = (x: number, y: number, w: number, h: number) => ({ left: (x - x0) * z, top: (y - fr.y) * z, width: w * z, height: h * z });
  const selected = sel.has(b.id), only = selected && sel.size === 1;
  const text = only ? selectedText() : null;
  return {
    id: b.id, part, type: b.type, left: x0 * z, top: offY(f, part) + fr.y * z, width: (x1 - x0) * z, height: fr.h * z,
    first: starts(fr), hard: starts(fr) && !!b.hardBreak, selected, multi: selected && !only, editing: S.editing?.blk === b,
    texts: b.type !== 'band' ? [] : placements(fr).filter((p) => p.t !== S.editing?.b).map(({ t, top, from, to }) => (
      { id: t.id, selected: t === text, ...place(t.x - 2, top, t.w + 4, Math.max(1, to - from) * t.size * t.lh) })),
    cells: b.type !== 'band' ? [] : cellsIn(b, fr, redraw).map(({ row, col, cell, top, bot }) => (
      { row, col, selected: only && S.selCell?.bid === b.id && S.selCell.ri === row && S.selCell.ci === col, ...place(cell.x0 + 1, top + 0.5, cell.x1 - cell.x0 - 2, bot - top - 1) })),
  };
}
// 切れ端に入っている、空のマス。文字が増えて伸びた分も、下げる
function cellsIn(b: BandBlock, fr: Frag, redraw: () => void) {
  const g = gridOf(b, redraw);
  if (!g) return [];
  const { cuts } = bandLayout(b);
  const { c0 = undefined, c1 = Infinity } = fr.lines ? {} : fr;
  const down = (y: number) => cuts.reduce((d, c) => (c.y < y - 0.01 ? d + c.d : d), y);
  return emptyCells(b, g).map(({ ri, ci, row, cell }) => ({ row: ri, col: ci, cell, top: down(row.top), bot: down(row.bot) }))
    .filter(({ top }) => c0 == null || (top >= c0 - 0.5 && top < c1 - 0.5))
    .map((c) => ({ ...c, top: fr.y - (c0 || 0) + c.top, bot: fr.y - (c0 || 0) + c.bot }));
}

// 選んでいるブロックに出すボタンの列。まとめて選んでいるときは、最初のブロックに出す
function toolsView(f: Flow, parts: Sheet[], sel: Set<string>): ToolsView | null {
  const b = f.blocks.find((x) => sel.has(x.id));
  if (!b || S.editing?.blk === b) return null;
  const part = partOf(parts, b), fr = parts[part].find((x) => x.b === b)!;
  const t = sel.size === 1 ? selectedText() : null;
  const [indentMin, indentMax] = t ? indentRange(f, t) : [0, 0];
  let cell = null;
  if (sel.size === 1 && b.type === 'band') {
    const text = b.texts.find((x) => x === t);
    cell = S.selCell?.bid === b.id ? S.selCell : text ? cellOfText(b, text) : null;
  }
  return {
    id: b.id, type: b.type, count: f.blocks.filter((x) => sel.has(x.id) && !isHolder(x)).length,
    text: t && {
      id: t.id, level: levelOf(f, t), bold: t.bold, underline: !!t.underline, font: t.font, list: listOf(t.text),
      align: t.align, lh: Math.round(t.lh * 100) / 100, size: t.size, indent: t.indent || 0, indentMin, indentMax,
    },
    heading: blockRank(f, b) < Infinity,
    cell: cell && { row: cell.ri, col: cell.ci },
    hard: !!b.hardBreak, gap: Math.round(b[gapKey(f, b)] || 0),
    below: offY(f, part) + fr.y * S.zoom < 44,
  };
}

// 文字が始まる所。何ページ目かと、そのページの中での上の端（pt）
export function textStart(f: Flow, { t, blk }: Unit) {
  for (const [part, frs] of flowLayout(f).entries()) {
    const at = frs.filter((fr) => fr.b === blk).flatMap(placements).find((p) => p.t === t);
    if (at) return { part, top: at.top };
  }
  return { part: 0, top: f.m.t };
}
// 直している段落の入力欄
export function editingView(): EditingView | null {
  if (!S.editing) return null;
  const { b: t, blk, f } = S.editing, z = S.zoom;
  const { part, top } = textStart(f, { t, blk });
  return {
    id: t.id, text: t.text, left: t.x * z, top: offY(f, part) + top * z, width: t.w * z + 1, height: t.size * t.lh * z,
    size: t.size * z, lh: t.lh, font: t.font, bold: t.bold, color: t.color, align: t.align,
  };
}
