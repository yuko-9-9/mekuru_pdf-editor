import { syncUi } from './bars';
import type { Snapshot } from './model';
import { snapshotPages } from './saving';
import { hist, S } from './state';

// 元に戻すための記録（戻すのは undo.ts）
export const histState = (): Snapshot => ({ pages: snapshotPages(), flows: structuredClone(S.flows), cur: S.cur, selected: [...S.selected] });
export function remember(before: Snapshot) {
  hist.undo.push(before);
  if (hist.undo.length > 100) hist.undo.shift();
  hist.redo = [];
  syncUi();
}
// 変更の直前に呼ぶ
export const commit = () => remember(histState());
