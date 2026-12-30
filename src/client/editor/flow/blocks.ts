import { say, setUi } from '../../ui';
import { commit, histState } from '../history';
import type { Block, Flow } from '../model';
import { refreshFlow } from '../screen';
import { curFlow, curItem, newId, S } from '../state';
import { clamp } from '../util';
import { setCurPart } from '../zoom';
import { isHolder, newTextBlock, pageLists, setPageLists } from './contents';
import { flowLayout, partOf } from './layout';
import { closeMarkPop } from './marks';
import { blocksOf, groupOf, selectedIds } from './selection';
import { removeBlocks, syncFlowPages } from './sheets';
import { editText, endText } from './text';

// ブロックを足す・消す・複製する。id は、まとめて選んでいる中の1つなら、まとめて

// id の後ろ（null なら最後）に段落を足して、文字を打てるようにする。何も書かずに閉じたら、足した段落は消える
export async function addBlockAfter(id: string | null) {
  await endText();
  const f = curFlow();
  if (!f) return;
  const ref = f.blocks.find((b) => b.id === id) ?? f.blocks.at(-1);
  // 白紙のページでは、そのページの空の段落に書く
  if (ref && isHolder(ref)) return editText(ref.id);
  const b = newTextBlock(f, ref), before = histState();
  f.blocks.splice(ref ? f.blocks.indexOf(ref) + 1 : 0, 0, b);
  syncFlowPages(f);
  await editText(b.id, { before, isNew: true });
}

export async function deleteBlock(id: string) {
  await endText();
  const f = curFlow();
  if (!f) return;
  const ids = new Set(groupOf(f, id));
  commit();
  removeBlocks(f, ids);
  if (S.selBlock && ids.has(S.selBlock)) S.selBlock = S.selRange = null;
  closeMarkPop();
  await refreshFlow(f);
}

function copyOf(b: Block): Block {
  const copy = { ...structuredClone(b), id: newId('b'), breakBefore: false, lead: 0 };
  if (copy.type === 'band') for (const t of copy.texts) t.id = newId('t');
  return copy;
}
// blocks の写しを、after の後ろの同じページ（なければ最後）に入れて選び、見えるところまで動かす
async function insertCopies(f: Flow, blocks: Block[], after: Block | undefined) {
  commit();
  const copies = blocks.map(copyOf), [head] = copies;
  head.hardBreak = false;
  f.blocks.splice(after ? f.blocks.indexOf(after) + 1 : f.blocks.length, 0, ...copies);
  setPageLists(f, pageLists(f));
  S.selBlock = head.id;
  S.selRange = copies.length > 1 ? [head.id, copies[copies.length - 1].id] : null;
  syncFlowPages(f);
  setCurPart(f, partOf(flowLayout(f), head));
  await refreshFlow(f);
  setUi({ reveal: head.id });
}
export async function duplicateBlock(id: string) {
  const f = curFlow();
  const blocks = f ? blocksOf(f, id) : [];
  if (f && blocks.length) await insertCopies(f, blocks, blocks.at(-1));
}

// コピーと貼り付け。別のページや、別の文書へも貼れる
let clip: Block[] = [];
export const hasBlockClip = () => clip.length > 0;
export function copyBlock(id: string) {
  const f = curFlow(), blocks = f ? blocksOf(f, id) : [];
  if (!blocks.length) return;
  clip = structuredClone(blocks);
  say(`${clip.length > 1 ? `${clip.length}個のブロック` : 'ブロック'}をコピーしました。貼り付けたい所のブロックを選んで ⌘V / Ctrl+V`);
}
export async function pasteBlock() {
  const f = curFlow(), item = curItem();
  if (!f || !item?.flowOf || !clip.length) return;
  const id = selectedIds(f).at(-1);
  await insertCopies(f, clip, id ? f.blocks.find((b) => b.id === id) : flowLayout(f)[item.part]?.at(-1)?.b);
  say('貼り付けました');
}

// 画像のブロックの大きさを変えている途中。width は pt、first は変え始めたとき
export function resizeImage(id: string, width: number, first: boolean) {
  const f = curFlow(), b = f?.blocks.find((x) => x.id === id);
  if (!f || b?.type !== 'img') return;
  if (first) commit();
  const w = clamp(width, 16, f.W - b.x - 4);
  b.h *= w / b.w;
  b.w = w;
  void refreshFlow(f);
}
