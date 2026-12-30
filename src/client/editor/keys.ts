import { isText, moveAnn, type Point } from '../annotations';
import { TOOLS, type Tool } from '../tools';
import { getUi, openGuide } from '../ui';
import { changeAnn, deleteSelectedAnn, typeIn } from './anns';
import { copyAnn, pasteAnn } from './clipboard';
import { pickOpen } from './files';
import { copyBlock, deleteBlock, duplicateBlock, hasBlockClip, pasteBlock } from './flow/blocks';
import { closeMarkPop } from './flow/marks';
import { moveBlockBy } from './flow/move';
import { clearSelection } from './flow/select';
import { selectedBlock, selectedText } from './flow/selection';
import { setTextStyle } from './flow/style';
import { typeInCell } from './flow/table';
import { editText } from './flow/text';
import { setTool } from './mode';
import { goPage } from './pages';
import { print, savePdf } from './save';
import { curFlow, findAnn, S, view } from './state';
import { redo, undo } from './undo';
import { $ } from './util';
import { openReplace } from './words';
import { fitPage, zoomIn, zoomOut } from './zoom';

// キーボードの操作（一覧は components/HelpDialog）

window.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const inField = e.isComposing || (e.target as Element).matches('input:not([type=checkbox]), textarea, select');
  const used = onAnyKey(e) || (!inField && ((S.tool === 'block' && onBlockKey(e)) || onAnnKey(e) || onPageKey(e)));
  if (used && e.key !== 'Escape') e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  if (e.key.startsWith('Arrow')) nudging = false;
});

// ここから下の関数は、キーを使ったら true を返す
const did = (_action: unknown) => true;
const hasMod = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;
const isDelete = (e: KeyboardEvent) => e.key === 'Delete' || e.key === 'Backspace';

// 保存や印刷などは、入力欄にいても効かせる
function onAnyKey(e: KeyboardEvent) {
  const key = e.key.toLowerCase();
  if (!hasMod(e)) return false;
  if (key === 'o') return did(pickOpen());
  if (key === 's' || (key === 'p' && S.pages.length)) {
    (document.activeElement as HTMLElement | null)?.blur(); // 打っている途中の文字も入れる
    return did(key === 'p' ? print() : savePdf(e.shiftKey ? 'as' : undefined));
  }
  return (key === 'h' || (e.altKey && e.code === 'KeyF')) && S.pages.length > 0 && did(openReplace());
}

// 編集モードのブロック
function onBlockKey(e: KeyboardEvent) {
  const key = e.key.toLowerCase(), mod = hasMod(e), b = selectedBlock(), t = selectedText();
  if (key === 'escape') return getUi().markPop ? did(closeMarkPop()) : (!!S.selAnn || !!b) && did(clearSelection());
  if (mod && key === 'v' && hasBlockClip() && curFlow()) return did(pasteBlock());
  if (!b) return false;
  if (key === 'enter' && S.selCell?.bid === b.id) return did(typeInCell(b.id, S.selCell.ri, S.selCell.ci));
  if (key === 'enter' && t) return did(editText(t.id));
  if (isDelete(e)) return did(deleteBlock(b.id));
  if (e.altKey && (key === 'arrowup' || key === 'arrowdown')) return did(moveBlockBy(b.id, key === 'arrowup' ? -1 : 1));
  if (mod && key === 'd') return did(duplicateBlock(b.id));
  if (mod && key === 'c') return did(copyBlock(b.id));
  return mod && key === 'b' && !!t && did(setTextStyle({ bold: !t.bold }));
}

// 選んでいる書き込み
const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
let nudging = false; // 矢印キーを押し続けているか（1回で元に戻せるように、まとめて覚える）
function onAnnKey(e: KeyboardEvent) {
  const key = e.key.toLowerCase(), a = findAnn(S.selAnn);
  if (hasMod(e)) {
    if (key === 'c') return copyAnn();
    if (key === 'x') return copyAnn() && did(deleteSelectedAnn());
    if (key === 'v') return pasteAnn();
    return key === 'd' && did(copyAnn() && pasteAnn());
  }
  if (!a || e.altKey) return false;
  if (isDelete(e)) return did(deleteSelectedAnn());
  if (key === 'enter' && isText(a)) return did(typeIn(a.id));
  const arrow = ARROWS[e.key];
  if (!arrow) return false;
  const step = e.shiftKey ? 10 : 1;
  changeAnn(moveAnn(a, (arrow[0] * step) / view.W, (arrow[1] * step) / view.H), !nudging);
  nudging = true;
  return true;
}

// 元に戻す・ページ送り・拡大と縮小・道具
function onPageKey(e: KeyboardEvent) {
  const key = e.key.toLowerCase();
  if (hasMod(e)) {
    if (key === 'z') return did(e.shiftKey ? redo() : undo());
    if (key === 'y') return did(redo());
    if (key === 'f') return did($('searchInput').focus());
    if (key === '=' || key === '+') return did(zoomIn());
    if (key === '-') return did(zoomOut());
    return key === '0' && did(fitPage());
  }
  if (key === '?' || (e.shiftKey && key === '/')) return did(openGuide());
  if (e.altKey) return false;
  if (key === 'escape') {
    S.selAnn = null;
    return did(setTool('select'));
  }
  if (key === 'arrowleft' || key === 'pageup') return did(goPage(S.cur - 1));
  if (key === 'arrowright' || key === 'pagedown') return did(goPage(S.cur + 1));
  const tool = (Object.keys(TOOLS) as Tool[]).find((name) => TOOLS[name].key === key);
  return !!tool && did(setTool(tool));
}
