import { useEffect, useRef } from 'react';
import { editor } from '../editorApi';
import { setUi, useUi, type Mark } from '../ui';

// 変更前 → 変更後
export const Diff = ({ mark }: { mark: Mark }) => (
  <div className="mp-diff"><del>{mark.before || '（なし）'}</del> → <ins>{mark.after || '（削除）'}</ins></div>
);

// 添削の印を押すと出る、変更点の吹き出し
export function MarkPop() {
  const { markPop, review } = useUi();
  const pop = useRef<HTMLDivElement>(null);
  const mark = review?.marks.find((m) => m.id === markPop?.id);

  // ほかの所を押したら閉じる
  useEffect(() => {
    if (!markPop) return;
    const onDown = (e: PointerEvent) => {
      const at = e.target as Element;
      if (!pop.current!.contains(at) && !at.closest('.fmark, .ai-change')) setUi({ markPop: null });
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [markPop]);

  return (
    <div ref={pop} id="markPop" className="mark-pop" role="dialog" aria-label="添削の変更点" hidden={!mark} style={{ left: markPop?.left, top: markPop?.top }}>
      {mark && (
        <>
          <div className="mp-head"><span className="mp-dot" style={{ background: mark.color }}></span><span className="mp-ver">{mark.version}</span></div>
          <Diff mark={mark} />
          <p className="mp-reason">{mark.reason}</p>
          <div className="mp-actions">
            <button type="button" className="btn small" onClick={() => editor.rejectMark?.(mark.id)}>元に戻す</button>
            <button type="button" className="btn small primary" onClick={() => editor.acceptMark?.(mark.id)}>OK（印を消す）</button>
          </div>
        </>
      )}
    </div>
  );
}
