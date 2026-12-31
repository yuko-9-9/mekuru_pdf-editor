import type { Tool } from '../tools';
import { say, setUi, UNDO } from '../ui';
import { endTyping } from './anns';
import { countEdited, hasChanges, startEditing } from './flow/changed';
import { closeMarkPop } from './flow/marks';
import { selectedBlock } from './flow/selection';
import { joinFlows } from './flow/sheets';
import { setTextStyle } from './flow/style';
import { endText } from './flow/text';
import { commit } from './history';
import { scheduleSave } from './saving';
import { drawOverlay, render, renderAll } from './screen';
import { curFlow, findAnn, isSheet, S } from './state';
import { clamp } from './util';
import { scrollToPage } from './zoom';

// 道具と編集モードの切り替え

export function setTool(tool: Tool) {
  endTyping();
  const editing = tool === 'block', turned = editing !== (S.tool === 'block');
  if (!editing) {
    void endText();
    S.selBlock = null;
    closeMarkPop();
  }
  if (turned && editing) {
    S.start = null;
    joinFlows();
    startEditing();
  }
  S.tool = tool;
  S.color = S.colors[tool] ?? S.color;
  if (tool !== 'select') S.selAnn = null;
  drawOverlay();
  // 編集モードでは、ページを縦につなげて表示する（まだブロックに分けていないページは、components/FlowLayer が分け始める）
  if (turned && curFlow()) void render().then(() => scrollToPage());
}

// 色・線の太さ・文字の大きさ。選んでいるものがあればそれに、なければ次に書くものに効かせる
export function setProp(...[prop, value]: ['color', string] | ['width' | 'size', number]) {
  if (S.tool === 'block' && selectedBlock()) {
    if (prop !== 'width') void setTextStyle({ [prop]: value });
    return;
  }
  Object.assign(S, { [prop]: value });
  if (prop === 'color' && S.colors[S.tool]) S.colors[S.tool] = value;
  const a = findAnn(S.selAnn);
  const fits = a && (prop === 'color' ? a.type !== 'white' && a.type !== 'image' : prop === 'width' || a.type === 'text');
  if (fits) {
    commit();
    Object.assign(a, { [prop]: value });
    scheduleSave();
  }
  drawOverlay();
}

// 「終わる」。直した所があれば、保存するか確かめる
export async function finishEdit() {
  await endText();
  if (hasChanges()) setUi({ done: countEdited() });
  else setTool('select');
}
export function endEdit(message: string) {
  setTool('select');
  say(message);
}

// 編集モードにする前のページに戻す
export async function revertEdit() {
  const f = curFlow();
  if (!f) return;
  await endText(false);
  commit();
  if (S.tool === 'block') setTool('select');
  const at = S.pages.findIndex((p) => isSheet(p, f));
  S.pages = S.pages.filter((p) => !isSheet(p, f));
  S.pages.splice(at, 0, ...structuredClone(f.src));
  delete S.flows[f.id];
  S.selBlock = null;
  S.cur = clamp(at, 0, S.pages.length - 1);
  closeMarkPop();
  await renderAll();
  scheduleSave();
  say(`編集モードをやめて、元のページに戻しました（${UNDO}編集モードに戻せます）`);
}
