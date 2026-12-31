import type { DropAt } from '../../flow';
import { say, setUi, UNDO } from '../../ui';
import { histState, remember } from '../history';
import type { Flow } from '../model';
import { drawOverlay, refreshFlow } from '../screen';
import { curFlow, curItem, S, sheetIndex } from '../state';
import { setCurPart } from '../zoom';
import { isHolder, keepPages, putIn, setPageLists, type Spot, takeOut } from './contents';
import { flowLayout, lastPartOf, partOf, starts } from './layout';
import { selectBlock } from './select';
import { blocksOf, groupOf } from './selection';
import { dropParts, syncFlowPages } from './sheets';
import { offY, partAt } from './view';

// ブロックを並べ替える・ほかのページへ移す。id は、まとめて選んでいる中の1つなら、まとめて

const orderOf = (f: Flow) => JSON.stringify(f.blocks.map((b) => [b.id, !!b.breakBefore, !!b.hardBreak]));
// ids のブロックを at の場所へ入れ替える。戻り値は、入れ替えたあとのページごとの並び
function place(f: Flow, ids: Set<string>, at: Spot) {
  const parts = flowLayout(f);
  const moving = f.blocks.filter((b) => ids.has(b.id) && !isHolder(b));
  const pages = takeOut(f, ids);
  moving[0].hardBreak = false;
  keepPages(f, pages, parts);
  putIn(pages, moving, at);
  setPageLists(f, pages);
  return pages;
}
// 白紙のページの、空の段落だけを動かそうとしたとき
function nothing() {
  drawOverlay();
  say('白紙のページには、動かすブロックがありません');
}
// show は、動かした先が見えるようにスクロールするとき
async function moveTo(id: string, at: Spot, show = false) {
  const f = curFlow();
  if (!f) return;
  const ids = new Set(groupOf(f, id)), [head] = blocksOf(f, id), next = at.before ?? at.after;
  if (!head) return nothing();
  if (next && ids.has(next.id)) return drawOverlay();
  const before = histState(), order = orderOf(f), old = flowLayout(f);
  const pages = place(f, ids, at);
  if (orderOf(f) === order) return drawOverlay();
  remember(before);
  const gone = dropParts(f, old, pages, ids);
  const goal = at.page - gone.filter((g) => g < at.page).length; // ページが減ったら、行き先の番号も詰める
  // 前のページに残りがあって、そちらへ上がってしまうときは、改ページで止める
  if (partOf(flowLayout(f), head) < goal) head.hardBreak = true;
  S.selBlock = f.blocks.some((b) => b.id === id) ? id : head.id;
  syncFlowPages(f);
  const parts = flowLayout(f), now = partOf(parts, head);
  setCurPart(f, now);
  await refreshFlow(f);
  if (show || now !== goal) setUi({ reveal: head.id });
  if (at.page === partOf(old, head)) return;

  const name = (part: number) => `${sheetIndex(f, part) + 1}ページ目`;
  const sent = old[at.page]?.some((fr) => starts(fr) && !ids.has(fr.b.id) && partOf(parts, fr.b) > goal);
  if (now > goal) say(`${name(goal)}にはもう入りきらないので、${name(now)}の頭に置きました`);
  else if (sent) say(`${name(now)}へ移しました。入りきらない分は、次のページへ送りました`);
  else if (parts[now].tight > (old[at.page]?.tight ?? 0) + 0.1) say(`${name(now)}へ移しました。ページに収まるように、間隔を少し詰めています`);
  else say(`${name(now)}へ移しました（${UNDO}戻せます）`);
}

// 1つ前・1つ後ろへ。ページの端まで来たら、となりのページの端へ移る
export async function moveBlockBy(id: string, by: 1 | -1) {
  const f = curFlow();
  if (!f) return;
  const ids = new Set(groupOf(f, id)), parts = flowLayout(f);
  const mine = f.blocks.filter((b) => ids.has(b.id)), [head] = blocksOf(f, id);
  if (!head) return nothing();
  if (by > 0) {
    const tail = mine[mine.length - 1], part = lastPartOf(parts, tail);
    const next = parts[part][parts[part].findIndex((fr) => fr.b === tail) + 1]?.b;
    if (next) await moveTo(id, { page: lastPartOf(parts, next), after: next }, true);
    else if (parts[part + 1]) await moveTo(id, { page: part + 1, before: parts[part + 1][0].b }, true);
    return;
  }
  const part = partOf(parts, mine[0]);
  const prev = parts[part][parts[part].findIndex((fr) => fr.b === mine[0]) - 1]?.b;
  if (prev) return moveTo(id, { page: partOf(parts, prev), before: prev }, true);
  if (!part) return;
  // 前のページの最後に入れてみて、入りきらなければ、最後のブロックと入れ替える
  const last = parts[part - 1].at(-1)!.b;
  const trial = structuredClone(f), twin = (b: { id: string }) => trial.blocks.find((x) => x.id === b.id)!;
  place(trial, ids, { page: part - 1, after: twin(last) });
  const fits = partOf(flowLayout(trial), twin(head)) < part;
  await moveTo(id, fits ? { page: part - 1, after: last } : { page: partOf(parts, last), before: last }, true);
}

// ほかのページへ（後ろのページならいちばん上、前のページならいちばん下）。goal は、いまのページから行き先のページを決める
async function send(id: string, goal: (from: number) => number) {
  const f = curFlow();
  const ids = new Set(f && groupOf(f, id));
  const head = f?.blocks.find((b) => ids.has(b.id));
  if (!f || !head) return;
  const parts = flowLayout(f), from = partOf(parts, head), to = goal(from);
  if (to < 0) return say('いちばん前のページです');
  if (to === from) return drawOverlay();
  const rest = (parts[to] ?? []).filter((fr) => !ids.has(fr.b.id));
  if (!rest.length) {
    // 最後のページの次は、新しいページを作る
    if (parts[from].some((fr) => !ids.has(fr.b.id))) return moveTo(id, { page: to }, true);
    say('いちばん後ろのページです');
    return drawOverlay();
  }
  const first = rest.find(starts)?.b, last = rest[rest.length - 1].b, end = lastPartOf(parts, last);
  // 次のページへ続いている表の後ろには入れられないので、その前に入れる
  if (to < from) await moveTo(id, end > to ? { page: partOf(parts, last), before: last } : { page: to, after: last }, true);
  else await moveTo(id, first ? { page: to, before: first } : { page: end, after: last }, true);
}
export const moveToPage = (id: string, by: 1 | -1) => send(id, (from) => from + by);
export const sendToPage = (id: string, page: string) => send(id, (from) => {
  const p = S.pages.find((x) => x.key === page);
  return p?.flowOf ? p.part : from;
});

// つかんだブロックを y（px）で離したときに入る場所と、そこに出す線の位置（px）
export function dropSpot(ids: string[], y: number) {
  const f = curFlow(), item = curItem();
  if (!f || !item?.flowOf) return null;
  const parts = flowLayout(f), part = S.stack ? partAt(y) : item.part;
  const frs = (parts[part] ?? []).filter((fr) => !ids.includes(fr.b.id));
  if (!frs.length) return null; // 動かしているブロックしかないページ
  // 前のページから続いている表の上には入れられないので、その後ろに入れる
  const under = frs.find((fr) => starts(fr) && (y - offY(f, part)) / S.zoom < fr.y + fr.h / 2);
  if (under) return { at: { page: part, before: under.b.id }, line: offY(f, part) + (under.y - 3) * S.zoom };
  // 次のページへ続いている表の後ろは、続きの終わった所
  const { b } = frs[frs.length - 1], page = lastPartOf(parts, b), end = parts[page].find((fr) => fr.b === b)!;
  return { at: { page, after: b.id }, line: offY(f, page) + (end.y + end.h + 3) * S.zoom };
}
export function dropBlock(id: string, at: DropAt | null) {
  if (!at) return selectBlock(id);
  const find = (x?: string) => curFlow()?.blocks.find((b) => b.id === x);
  void moveTo(id, { page: at.page, before: find(at.before), after: find(at.after) });
}
