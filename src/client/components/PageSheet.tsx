import { useEffect } from 'react';
import { editor } from '../editorApi';
import { touch, useUi } from '../ui';
import { IconButton } from './IconButton';

type ActProps = { icon: string; name: string; off?: boolean; danger?: boolean; onClick: () => void };
const Act = ({ icon, name, off, danger, onClick }: ActProps) => (
  <button type="button" className={danger ? 'danger' : undefined} disabled={off} onClick={onClick}>
    <svg><use href={`#i-${icon}`}/></svg>{name}
  </button>
);

// いまのページの「⋯」を押すと下から出るボタン（指で使う画面と、狭い画面）。続けて動かせるように、消すか閉じるまで出しておく
export function PageSheet({ onClose }: { onClose: () => void }) {
  const { page, pages } = useUi();
  const i = page - 1;

  // 一覧のほかを押すか、Esc で閉じる（一覧でほかのページを選んだら、そのページの操作になる）
  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (!(e.target as Element).closest('.pages')) onClose();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('click', outside);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('click', outside);
      window.removeEventListener('keydown', esc, true);
    };
  }, [onClose]);

  return (
    <div className="page-sheet" role="group" aria-label={`${page}ページ目の操作`}>
      <div className="page-sheet-head">
        <b>{page}ページ目</b><small>全{pages.length}ページ</small>
        <IconButton icon="close" label="閉じる" onClick={onClose} />
      </div>
      <div className="page-acts">
        <Act icon="prev" name="前へ" off={page <= 1} onClick={() => editor.movePage?.(i, i - 1)} />
        <Act icon="next" name="後ろへ" off={page >= pages.length} onClick={() => editor.movePage?.(i, i + 1)} />
        <Act icon="rotate" name="回転" onClick={() => editor.rotatePage?.(i)} />
        <Act icon="copy" name="複製" onClick={() => editor.duplicatePage?.(i)} />
        <Act icon="trash" name="削除" danger onClick={() => { onClose(); editor.deletePage?.(i); }} />
      </div>
      <p>{touch ? '一覧のページを長く押すと、つかんで並べ替えられます' : '一覧のページをドラッグしても、並べ替えられます'}</p>
    </div>
  );
}
