import { useCallback, useRef, useState, type DragEvent } from 'react';
import { editor } from '../editorApi';
import { touch, useUi } from '../ui';
import { useFingerSort } from '../useFingerSort';
import { PageSheet } from './PageSheet';
import { Thumb } from './Thumb';

// カーソルの下にあるページの番号と、その前と後ろのどちらに入れるか。狭い画面では、一覧は横に並ぶ
function spot(e: DragEvent) {
  const li = (e.target as Element).closest('li');
  if (!li) return null;
  const box = li.getBoundingClientRect(), row = getComputedStyle(li.parentElement!).gridAutoFlow === 'column';
  return { over: Number(li.dataset.i), after: row ? e.clientX > box.left + box.width / 2 : e.clientY > box.top + box.height / 2 };
}

// 左のページ一覧（狭い画面では上に出す）
export function PagesPanel() {
  const { pages, page, dropPage } = useUi();
  const checked = pages.filter((p) => p.checked).length;
  // ドラッグで並べ替えているページ（from）と、いま入る場所
  const [drag, setDrag] = useState<{ from: number; over?: number; after?: boolean } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const sort = useFingerSort(list);
  const [sheet, setSheet] = useState(false); // いまのページの操作を下に出しているか（指で使う画面と、狭い画面）
  const toggleSheet = useCallback(() => setSheet((shown) => !shown), []);
  const closeSheet = useCallback(() => setSheet(false), []);

  function onDragStart(e: DragEvent) {
    const from = spot(e)!.over;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(from));
    setDrag({ from });
  }
  function onDragOver(e: DragEvent) {
    const at = drag && spot(e);
    if (!at) return;
    e.preventDefault();
    e.stopPropagation();
    setDrag({ from: drag.from, ...at });
  }
  function onDrop(e: DragEvent) {
    const at = drag && spot(e);
    if (!at) return;
    e.preventDefault();
    e.stopPropagation();
    const to = at.over + (at.after ? 1 : 0);
    editor.movePage?.(drag.from, drag.from < to ? to - 1 : to);
  }

  return (
    <aside className="pages" aria-label="ページ一覧">
      <div className="pages-head">
        <span>ページ</span>
        <span className="pages-hint">{touch ? '長く押して並べ替え' : 'ドラッグで並べ替え'}</span>
      </div>
      <ol
        ref={list} id="thumbList" className={sort.held === undefined ? undefined : 'sorting'} {...sort.on}
        onDragStart={onDragStart} onDragOver={onDragOver} onDrop={onDrop} onDragLeave={() => drag && setDrag({ from: drag.from })} onDragEnd={() => setDrag(null)}
      >
        {pages.map((p, i) => {
          const marks = [
            i === drag?.from && 'dragging',
            i === sort.held && 'held',
            i === drag?.over && (drag.after ? 'drop-after' : 'drop-before'),
            p.id === dropPage && 'drop-to',
          ];
          return <Thumb key={p.id} {...p} index={i} current={i === page - 1} marks={marks.filter(Boolean).join(' ')} shift={sort.shift(i)} onMore={toggleSheet} />;
        })}
      </ol>
      <div className="sel-bar" id="selBar" hidden={!checked}>
        <span id="selCount">{`${checked}ページ選択中`}</span>
        <button id="selExtractBtn" type="button" className="btn small primary" onClick={() => editor.extract?.()}><svg><use href="#i-extract"/></svg><span>抽出</span></button>
        <button id="selClearBtn" type="button" className="link-btn" onClick={() => editor.clearChecked?.()}>解除</button>
      </div>
      {sheet && <PageSheet onClose={closeSheet} />}
    </aside>
  );
}
