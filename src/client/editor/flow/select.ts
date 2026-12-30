import { say } from '../../ui';
import { drawOverlay } from '../screen';
import { curFlow, S } from '../state';
import { isHolder } from './contents';
import { blockRank } from './format';
import { selectedIds } from './selection';
import { endText } from './text';

// ブロックを選ぶ。まとめて選んでいる中の1つなら、only でなければ選び方は変えない。text は、ブロックの中の文字
export function selectBlock(id: string, text?: string, only?: boolean) {
  void endText();
  if (only || !selectedIds(curFlow()).includes(id)) {
    S.selBlock = id;
    S.selRange = null;
  }
  if (text) S.selText = text;
  S.selCell = null;
  S.selAnn = null;
  drawOverlay();
}
export function selectTo(id: string) {
  S.selRange = [S.selRange?.[0] ?? S.selBlock ?? id, id];
  drawOverlay();
}
export function selectCell(id: string, ri: number, ci: number) {
  void endText();
  S.selBlock = id;
  S.selRange = null;
  S.selCell = { bid: id, ri, ci };
  S.selText = null;
  S.selAnn = null;
  drawOverlay();
}
// 見出しから、次の同じか上の強さの見出しの手前まで
export function selectSection(id: string) {
  const f = curFlow();
  const i = f ? f.blocks.findIndex((b) => b.id === id) : -1;
  if (!f || i < 0) return;
  const rank = blockRank(f, f.blocks[i]);
  const next = f.blocks.findIndex((b, j) => j > i && blockRank(f, b) <= rank);
  const all = f.blocks.slice(i, next < 0 ? undefined : next).filter((b) => !isHolder(b)), n = all.length;
  S.selBlock = id;
  S.selRange = n > 1 ? [id, all[n - 1].id] : null;
  drawOverlay();
  say(n > 1 ? `見出しから下の ${n} 個のブロックを選びました。まとめて複製・コピー・移動・削除できます` : 'この見出しの下には、まとめるブロックがありません');
}
// 直しているときは、直し終わるだけ
export function clearSelection() {
  if (S.editing) return void endText();
  S.selBlock = null;
  S.selRange = null;
  S.selAnn = null;
  drawOverlay();
}
