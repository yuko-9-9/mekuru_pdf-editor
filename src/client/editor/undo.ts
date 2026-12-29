import { closeMarkPop } from './flow/marks';
import { joinFlows, refreshFlowThumbs } from './flow/sheets';
import { endText } from './flow/text';
import { histState } from './history';
import { setTool } from './mode';
import { scheduleSave } from './saving';
import { renderAll } from './screen';
import { hist, S } from './state';

async function go(from: 'undo' | 'redo', to: 'undo' | 'redo') {
  await endText();
  const next = hist[from].pop();
  if (!next) return;
  hist[to].push(histState());
  S.pages = next.pages;
  S.flows = next.flows;
  S.cur = Math.min(next.cur, S.pages.length - 1);
  S.selected = new Set(next.selected);
  S.selBlock = null;
  S.selAnn = null;
  closeMarkPop();
  Object.values(S.flows).forEach(refreshFlowThumbs);
  // 編集モードにする前まで戻したときは、すぐまた変換しないように、編集モードを抜ける
  if (S.tool === 'block' && S.pages.some((p) => !p.flowOf)) setTool('select');
  if (S.tool === 'block') joinFlows();
  await renderAll();
  scheduleSave();
}
export const undo = () => go('undo', 'redo');
export const redo = () => go('redo', 'undo');
