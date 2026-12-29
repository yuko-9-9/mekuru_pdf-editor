import { setUi } from '../../ui';
import { histState, remember } from '../history';
import type { Snapshot } from '../model';
import { refreshFlow, render } from '../screen';
import { curFlow, S } from '../state';
import { setCurPart } from '../zoom';
import { findText } from './layout';
import { closeMarkPop, dropMarks } from './marks';
import { removeBlocks, syncFlowPages } from './sheets';
import { editingView, textStart } from './view';

// 段落や表の文字を直す。その場に入力欄（components/ParagraphEditor）を重ねて、打つたびに枠の高さとページの流れを直す

// 足したばかりの文字なら isNew。before は、元に戻したときの状態（なければ、いまの状態）
export async function editText(id: string, { before, isNew = false }: { before?: Snapshot; isNew?: boolean } = {}) {
  const f = curFlow();
  const u = f && findText(f, id);
  if (!u) return;
  await endText();
  S.editing = { b: u.t, blk: u.blk, f, before: before ?? histState(), orig: isNew ? null : u.t.text };
  setCurPart(f, textStart(f, u).part);
  S.selBlock = u.blk.id;
  closeMarkPop();
  await render();
}

let timer = 0;
export function changeText(text: string) {
  if (!S.editing) return;
  const { b: t, blk, f } = S.editing;
  t.text = text;
  dropMarks(f, new Set([t.id])); // 手で直すと、添削の印の位置がずれる
  setUi({ editing: editingView() });
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    syncFlowPages(f);
    setCurPart(f, textStart(f, { t, blk }).part); // 長くなって次のページへ移ったら、ついていく
    void render();
  }, 60);
}

// 直し終わる。save でなければ、直す前の文字に戻す
export async function endText(save = true) {
  if (!S.editing) return;
  const { b: t, blk, f, before, orig } = S.editing;
  S.editing = null;
  window.clearTimeout(timer);
  t.text = save ? t.text.trimEnd() : orig ?? '';
  const empty = !t.text.trim();
  // 空のマスに何も書かなかったら、文字の場所ごと消す
  if (empty && blk.type === 'band' && orig === null) blk.texts = blk.texts.filter((x) => x !== t);
  // 空になった段落は消す（白紙のページを残しておくための段落は、見えないまま残す）
  if (empty && blk.type === 'text') {
    if (!blk.holder) removeBlocks(f, new Set([blk.id]));
    if (S.selBlock === blk.id) S.selBlock = null;
  }
  if (t.text !== orig && !(empty && orig === null)) remember(before);
  if (S.flows[f.id]) await refreshFlow(f);
}
