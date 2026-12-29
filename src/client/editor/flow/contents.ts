import type { Block, Flow, Sheet, TextBlock } from '../model';
import { newId, sheetAt } from '../state';
import { flowLayout, partOf, starts, textUnits } from './layout';

// ページごとの中身。ブロックは f.blocks に1列に並べて持ち、ページの頭のブロックに、区切り（breakBefore）と頭の余白（lead）を持たせる。
// head は、ブロックを抜く前にそのページの頭だったブロック
export type Content = { lead: number; bs: Block[]; head?: Block };

// 区切りでページごとに分ける
export function pageLists(f: Flow) {
  const out: Content[] = [];
  f.blocks.forEach((b, i) => {
    if (!i || b.breakBefore) out.push({ lead: b.lead || 0, bs: [] });
    out[out.length - 1].bs.push(b);
  });
  return out;
}
// ページごとに分けた並びを、f.blocks に戻す
export function setPageLists(f: Flow, pages: Content[]) {
  const ps = pages.map((p) => {
    // ほかのブロックが入ったら、白紙のページを残すための空の段落はいらない
    const real = p.bs.filter((b) => !isHolder(b));
    return { lead: p.lead, bs: real.length ? real : p.bs.slice(0, 1) };
  }).filter((p) => p.bs.length);
  ps.forEach((p, i) => p.bs.forEach((b, j) => {
    // 頭でなくなったブロックの余白は消す（あふれて自分で頭に来ているブロックの余白は、そのまま残す）
    if (j && (b.breakBefore || b === f.blocks[0])) b.lead = 0;
    b.breakBefore = i > 0 && !j;
    if (!j) b.lead = p.lead;
  }));
  f.blocks = ps.flatMap((p) => p.bs);
}
// 画面で見えているとおりの、ページごとの中身（前のページからあふれてきたものも、いまあるページの中身とみなす）
export function sheetLists(f: Flow) {
  return flowLayout(f).map((p): Content => {
    const top = p[0] && starts(p[0]) ? p[0].b : null;
    if (top) top.hardBreak = false; // ページの区切りになるので、改ページはいらない
    return { lead: top?.lead || 0, bs: p.length ? p.filter(starts).map((fr) => fr.b) : [newHolder(f)] };
  });
}

// 新しい段落。書式は、となりの ref か、ほかの段落に合わせる
export function newTextBlock(f: Flow, ref?: Block): TextBlock {
  const isText = (b: Block | undefined): b is TextBlock => b?.type === 'text';
  const like = isText(ref) ? ref : f.blocks.findLast(isText) ?? textUnits(f).map((u) => u.t).findLast((t) => !t.bold);
  const { size = 12, font = 'sans', color = '#1c2024', lh = 1.6 } = like ?? {};
  const { x, w } = like?.align === 'left' ? like : { x: f.left, w: f.right - f.left };
  return { id: newId('b'), type: 'text', text: '', size, font, bold: false, color, lh, align: 'left', x, w, gap: ref ? Math.min(12, size * 0.5) : 0 };
}
// 白紙のページを残しておくための、空の段落（クリックして文字を入れると、ふつうの段落になる）
export const newHolder = (f: Flow): TextBlock => ({ ...newTextBlock(f), orig: '', holder: true });
export const isHolder = (b: Block) => b.type === 'text' && !!b.holder && !b.text.trim();

// ブロックを抜いた、ページごとの並び（中身がなくなったページも、空のまま残る）。
// 改ページのブロックを抜くときは、後ろのブロックが前のページへ上がらないように、改ページを次のブロックに引き継ぐ
export function takeOut(f: Flow, ids: Set<string>) {
  return pageLists(f).map((p): Content => {
    let hard = false;
    const bs = p.bs.filter((b) => {
      if (ids.has(b.id)) { hard ||= !!b.hardBreak; return false; }
      if (hard) { b.hardBreak = true; hard = false; }
      return true;
    });
    return { ...p, bs, head: p.bs[0] };
  });
}
// ブロックを入れる場所。page は画面で何ページ目か（0から）、before か after はとなりのブロック
export type Spot = { page: number; before?: Block; after?: Block };
// 抜いたブロックを入れる。となりがなければ、最後に新しいページを作って入れる
export function putIn(pages: Content[], moving: Block[], at: Spot) {
  const nb = at.before || at.after;
  const i = nb ? pages.findIndex((p) => p.bs.includes(nb)) : -1;
  if (!nb || i < 0) { pages.push({ lead: 0, bs: moving }); return; }
  const { bs } = pages[i];
  const j = bs.indexOf(nb) + (at.before ? 0 : 1);
  if (i < at.page && j > 0) {
    // 前のページからあふれてきた所や、改ページの後ろに入れるとき：ここから下を、このページの中身にする
    if (at.before) nb.hardBreak = false;
    const rest = [...moving, ...bs.splice(j)];
    if (pages[i + 1]) pages[i + 1].bs.unshift(...rest);
    else pages.push({ lead: 0, bs: rest });
    return;
  }
  if (at.before && nb.hardBreak) { nb.hardBreak = false; moving[0].hardBreak = true; }
  bs.splice(j, 0, ...moving);
}
// 中身がなくなるページに画像やはんこが重ねてあるときは、一緒に消えないように、白紙のページとして残す。parts は、抜く前の画面の並び
export function keepPages(f: Flow, pages: Content[], parts: Sheet[]) {
  for (const p of pages) {
    if (!p.bs.length && p.head && sheetAt(f, partOf(parts, p.head))?.anns.length) p.bs.push(newHolder(f));
  }
}

// 並べ替えても、ページの区切りは同じ場所（前から何番目か）に残す
export function reorderBlocks(f: Flow, next: Block[]) {
  const at = f.blocks.map((b, i) => ({ breakBefore: !!b.breakBefore, lead: !i || b.breakBefore ? b.lead || 0 : 0 }));
  next.forEach((b, i) => Object.assign(b, at[i]));
  f.blocks = next;
}
