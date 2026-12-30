import { dropHits, syncUi } from '../bars';
import type { Flow, FlowSheet, Sheet } from '../model';
import { curItem, flowOf, isSheet, newId, removePages, S, sheetIndex, stayAt } from '../state';
import { isDirty, noteStart } from './changed';
import { type Content, keepPages, newHolder, pageLists, setPageLists, sheetLists, takeOut } from './contents';
import { flowLayout, partOf, textUnits } from './layout';
import { dropMarks } from './marks';

// 編集モードの文書と、ページの一覧（S.pages）を合わせる

// 流し込んだ結果に合わせて、ページの枚数を増やしたり減らしたりする
export function syncFlowPages(f: Flow) {
  const n = Math.max(1, flowLayout(f).length);
  const cur = curItem();
  const count = S.pages.length;
  removePages((p) => isSheet(p, f) && p.part >= n);
  let added = false;
  for (let part = 0; part < n; part++) {
    if (sheetIndex(f, part) >= 0) continue;
    S.pages.splice(sheetIndex(f, part - 1) + 1, 0, newSheetPage(f, part));
    added = true;
  }
  stayAt(cur);
  if (added || S.pages.length !== count) dropHits();
  refreshFlowThumbs(f);
}
export const newSheetPage = (f: Flow, part: number): FlowSheet => ({ key: newId(`${f.id}-p`), flowOf: f.id, part, blank: { w: f.W, h: f.H }, rot: 0, anns: [] });

// 編集モードのページの小さい絵を描き直す（打っているあいだは待つ）
const oldLooks = new Set<string>();
let timer = 0;
export function refreshFlowThumbs(f: Flow) {
  oldLooks.add(f.id);
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    for (const id of oldLooks) S.looks[id] = (S.looks[id] || 0) + 1;
    oldLooks.clear();
    syncUi();
  }, 250);
}

// 中身がなくなったページを一覧からも外して、後ろのページの番号を詰める（書き込みが、別のページの上に残らないように）。
// parts は抜く前の画面の並び、pages は抜いたあとのページごとの並び。戻り値は、外したページ（抜く前の番号）
export function dropParts(f: Flow, parts: Sheet[], pages: Content[], ids: Set<string>) {
  const bare = parts.map((p, i) => (p.every((fr) => ids.has(fr.b.id)) ? i : -1)).filter((i) => i >= 0);
  const empty = new Set(pages.map((p) => (!p.bs.length && p.head ? partOf(parts, p.head) : -1)));
  const gone = bare.filter((i) => empty.has(i));
  // あふれた分だけのページは、ページが減ったときだけ外す
  const less = parts.length - gone.length - flowLayout(f).length;
  if (less > 0) gone.push(...bare.filter((i) => !empty.has(i)).slice(0, less));
  if (!gone.length) return gone;
  removePages((p) => isSheet(p, f) && gone.includes(p.part));
  for (const p of S.pages) if (isSheet(p, f)) p.part -= gone.filter((g) => g < p.part).length;
  dropHits();
  return gone;
}
// ブロックを、中の文字の添削の印と一緒に消す。whole はページごと消すとき（重ねてある画像やはんこも一緒に消える）
export function removeBlocks(f: Flow, ids: Set<string>, whole = false) {
  dropMarks(f, new Set(textUnits(f).filter((u) => ids.has(u.blk.id)).map((u) => u.t.id)));
  const parts = flowLayout(f);
  const pages = takeOut(f, ids);
  if (!whole) keepPages(f, pages, parts);
  setPageLists(f, pages);
  if (f.blocks.length) dropParts(f, parts, pages, ids);
}

// part 枚目のページの後ろに、白紙のページを足す。戻り値は、足したページ
export function addSheet(f: Flow, part: number) {
  if (!f.blocks.length) f.blocks = [newHolder(f)];
  const pages = pageLists(f);
  const last = flowLayout(f)[part].at(-1)!.b;
  const i = pages.findIndex((p) => p.bs.includes(last));
  // 前のページからあふれている分は、白紙のページの次のページへ
  const rest = pages[i].bs.splice(pages[i].bs.indexOf(last) + 1);
  if (rest.length) {
    rest[0].hardBreak = false;
    if (pages[i + 1]) pages[i + 1].bs.unshift(...rest);
    else pages.push({ lead: 0, bs: rest });
  }
  const holder = newHolder(f);
  pages.splice(i + 1, 0, { lead: 0, bs: [holder] });
  setPageLists(f, pages);
  const page = newSheetPage(f, partOf(flowLayout(f), holder));
  for (const p of S.pages) if (isSheet(p, f) && p.part >= page.part) p.part++;
  S.pages.splice(sheetIndex(f, page.part - 1) + 1, 0, page);
  // 元のページに戻したときも、足した白紙は残す
  f.src.splice(Math.min(page.part, f.src.length), 0, { key: newId('blank-'), blank: page.blank, rot: 0, anns: [] });
  syncFlowPages(f);
  return page;
}
// 左の一覧でページを並べ替えたら、編集モードの文書の中身も同じ順番にする
export function orderFlow(f: Flow) {
  const items = S.pages.filter((p) => isSheet(p, f));
  if (items.every((p, i) => p.part === i)) return;
  const lists = sheetLists(f);
  setPageLists(f, items.map((p) => lists[p.part]).filter(Boolean));
  items.forEach((p, i) => { p.part = i; });
  syncFlowPages(f);
}
// となり合う同じ大きさのページは、1つの文書にまとめる（別々に編集モードにしたページのあいだでも、ブロックを動かせるように）
export function joinFlows() {
  for (let i = 1; i < S.pages.length; i++) {
    const g = flowOf(S.pages[i - 1]), f = flowOf(S.pages[i]);
    if (!g || !f || g === f || Math.abs(g.W - f.W) >= 1 || Math.abs(g.H - f.H) >= 1) continue;
    if (g.versions.length && f.versions.length) continue; // 添削の版がどちらにもあるときは、混ざらないように分けておく
    const dirty = isDirty(g) || isDirty(f);
    const t = Math.min(g.m.t, f.m.t);
    const lists: Record<string, Content[]> = {};
    for (const x of [g, f]) lists[x.id] = sheetLists(x).map((p) => ({ ...p, lead: p.lead + x.m.t - t }));
    const items = S.pages.filter((p) => isSheet(p, g) || isSheet(p, f));
    g.m = { t, b: Math.min(g.m.b, f.m.b) };
    g.left = Math.min(g.left, f.left);
    g.right = Math.max(g.right, f.right);
    setPageLists(g, items.map((p) => lists[p.flowOf][p.part]).filter(Boolean));
    items.forEach((p, k) => { p.flowOf = g.id; p.part = k; });
    g.src = [...g.src, ...f.src];
    g.marks = [...g.marks, ...f.marks];
    if (f.versions.length) { g.versions = f.versions; g.curVer = f.curVer; }
    delete S.flows[f.id];
    if (S.start) {
      delete S.start[f.id];
      noteStart(g, dirty);
    }
  }
}
