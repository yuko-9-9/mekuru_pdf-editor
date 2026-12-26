import { useEffect } from 'react';
import { editor } from '../editorApi';
import { getUi, useUi } from '../ui';
import { useChange } from '../useChange';

// 下の表示バー：ページ送り、拡大・縮小、回転
export function ViewBar() {
  const { page, pages, zoom } = useUi();
  const input = useChange((el) => {
    if (el.value) editor.goPage?.(Number(el.value) - 1);
    el.value = String(getUi().page); // 空や範囲の外の番号は、いまのページに直す
    el.blur();
  });
  useEffect(() => {
    input.current!.value = String(page);
  }, [input, page]);

  return (
    <div className="viewbar" aria-label="表示">
      <button id="prevBtn" type="button" className="icon-btn" data-tip="前のページ（←）" aria-label="前のページ" disabled={page <= 1} onClick={() => editor.goPage?.(page - 2)}><svg><use href="#i-prev"/></svg></button>
      <label className="page-num">
        <input ref={input} id="pageInput" type="number" min={1} max={pages.length} aria-label="ページ番号" onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
        <span>/ <span id="pageTotal">{pages.length}</span></span>
      </label>
      <button id="nextBtn" type="button" className="icon-btn" data-tip="次のページ（→）" aria-label="次のページ" disabled={page >= pages.length} onClick={() => editor.goPage?.(page)}><svg><use href="#i-next"/></svg></button>
      <span className="sep"></span>
      <button id="zoomOutBtn" type="button" className="icon-btn" data-tip="縮小（⌘−）" aria-label="縮小" onClick={() => editor.zoomOut?.()}><svg><use href="#i-minus"/></svg></button>
      <span id="zoomLabel">{`${Math.round(zoom * 100)}%`}</span>
      <button id="zoomInBtn" type="button" className="icon-btn" data-tip="拡大（⌘＋）" aria-label="拡大" onClick={() => editor.zoomIn?.()}><svg><use href="#i-plus"/></svg></button>
      <button id="fitBtn" type="button" className="icon-btn" data-tip="幅に合わせる" aria-label="幅に合わせる" onClick={() => editor.fitWidth?.()}><svg><use href="#i-fit"/></svg></button>
      <button id="fitPageBtn" type="button" className="icon-btn" data-tip="ページ全体を表示（⌘0）" aria-label="ページ全体を表示" onClick={() => editor.fitPage?.()}><svg><use href="#i-fit-page"/></svg></button>
      <span className="sep"></span>
      <button id="rotateBtn" type="button" className="icon-btn" data-tip="このページを回転" aria-label="このページを回転" onClick={() => editor.rotatePage?.(page - 1)}><svg><use href="#i-rotate"/></svg></button>
    </div>
  );
}
