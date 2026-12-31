import { rotateAnn } from '../annotations';
import { say, touch, UNDO } from '../ui';
import { endTyping } from './anns';
import { syncUi } from './bars';
import { flowLayout } from './flow/layout';
import { closeMarkPop } from './flow/marks';
import { addSheet, orderFlow, removeBlocks, syncFlowPages } from './flow/sheets';
import { endText } from './flow/text';
import { commit } from './history';
import { pageSize } from './pdf';
import { scheduleSave } from './saving';
import { render, renderAll } from './screen';
import { curItem, flowOf, isSheet, newId, removePages, S, stayAt } from './state';
import { clamp } from './util';
import { fit, scrollToPage, scrollToPart } from './zoom';

// ページをめくる・並べ替える・足す・消す。i は何ページ目か（0から）

export function goPage(i: number) {
  if (!S.pages.length || !Number.isFinite(i)) return;
  i = clamp(Math.trunc(i), 0, S.pages.length - 1);
  // 編集モードで縦につないで表示しているときは、そのページまでスクロールする
  if (S.stack && S.pages[i].flowOf === S.stack.id) {
    void endText();
    S.cur = i;
    syncUi();
    scrollToPage(true);
    scheduleSave();
    return;
  }
  if (i !== S.cur) {
    endTyping();
    void endText();
    closeMarkPop();
    S.cur = i;
    S.selAnn = null;
    syncUi();
    scheduleSave();
  }
  void render().then(() => scrollToPage());
}

export async function movePage(from: number, to: number) {
  if (to < 0 || to >= S.pages.length || from === to) return;
  commit();
  const cur = curItem();
  const [p] = S.pages.splice(from, 1);
  S.pages.splice(to, 0, p);
  stayAt(cur);
  const f = flowOf(p);
  if (f) orderFlow(f);
  await renderAll();
  if (p.flowOf && p.flowOf === S.stack?.id) scrollToPart(p.part, true);
  scheduleSave();
}

export async function rotatePage(i: number) {
  const item = S.pages[i];
  if (item.flowOf) return say('編集モードのページは回転できません');
  endTyping();
  commit();
  const { width, height } = await pageSize(item);
  item.anns = item.anns.map((a) => rotateAnn(a, width, height));
  item.rot = (item.rot + 90) % 360;
  if (i === S.cur) await fit('page');
  await renderAll();
  scheduleSave();
}

export async function duplicatePage(i: number) {
  const item = S.pages[i];
  if (item.flowOf) return say(`編集モードのページは複製できません（ブロックの複製は${touch ? '、選ぶと出るボタンから' : ' ⌘D / Ctrl+D'}）`);
  commit();
  S.pages.splice(i + 1, 0, { ...item, key: newId(`${item.key}-c`), anns: structuredClone(item.anns).map((a) => ({ ...a, id: newId('a') })) });
  S.cur = i + 1;
  await renderAll();
  scheduleSave();
  say(`${i + 1}ページを複製しました`);
}

// いま見ているページと同じ大きさの白紙を、その後ろに入れる
export async function addBlankPage() {
  await endText();
  const item = curItem();
  if (!item) return;
  commit();
  const f = flowOf(item);
  if (f && item.flowOf) {
    stayAt(addSheet(f, item.part));
    S.selBlock = S.selRange = null;
  } else {
    const { width: w, height: h } = await pageSize(item);
    S.pages.splice(++S.cur, 0, { key: newId('blank-'), blank: { w, h }, rot: 0, anns: [] });
  }
  await renderAll();
  scrollToPage(true);
  scheduleSave();
  say(f ? '白紙のページを追加しました。ほかのページのブロックを、ドラッグで入れられます' : '白紙のページを追加しました');
}

export async function deletePage(i: number) {
  await endText();
  const item = S.pages[i], f = flowOf(item);
  if (!f && S.pages.length <= 1) return say('最後の1ページは削除できません');
  commit();
  if (f && item.flowOf) {
    removeBlocks(f, new Set(flowLayout(f)[item.part]?.map((fr) => fr.b.id)), true);
    if (f.blocks.length || S.pages.every((p) => isSheet(p, f))) syncFlowPages(f);
    else {
      removePages((p) => isSheet(p, f));
      delete S.flows[f.id];
    }
  } else removePages((p) => p === item);
  await renderAll();
  scheduleSave();
  say(`${i + 1}${f ? 'ページ目のブロック' : 'ページ'}を削除（${UNDO}元に戻せます）`);
}

// 左の一覧のチェック
export function checkPage(id: string, on: boolean) {
  if (on) S.selected.add(id);
  else S.selected.delete(id);
  syncUi();
  scheduleSave();
}
export function clearChecked() {
  S.selected.clear();
  syncUi();
  scheduleSave();
}
