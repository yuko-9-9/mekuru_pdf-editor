import { memo, useEffect, useRef } from 'react';
import { editor } from '../editorApi';
import type { PageInfo } from '../ui';

// ページの小さい絵。見えたものから描く（ページが多くても重くならないように）
function Picture({ id, look }: { id: string; look: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let old = false;
    const seen = new IntersectionObserver(async (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      const pic = await editor.thumb?.(id);
      if (!pic || old) return;
      const c = canvas.current!;
      c.width = pic.width;
      c.height = pic.height;
      c.getContext('2d')!.drawImage(pic, 0, 0);
    }, { rootMargin: '300px' });
    seen.observe(canvas.current!);
    return () => {
      old = true;
      seen.disconnect();
    };
  }, [id, look]);
  return <canvas ref={canvas} />;
}

function RowButton({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button type="button" className="icon-btn small" title={label} aria-label={label} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <svg><use href={`#i-${icon}`}/></svg>
    </button>
  );
}

type Props = PageInfo & {
  index: number;
  current: boolean;
  marks: string; // ドラッグ中の目印
};

// 左の一覧の1ページ
export const Thumb = memo(function Thumb({ id, anns, checked, look, index, current, marks }: Props) {
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (current) item.current!.scrollIntoView({ block: 'nearest' });
  }, [current, index]);

  return (
    <li ref={item} data-i={index} data-id={id} className={`${current ? 'cur ' : ''}${marks}`.trim()} title="クリックで表示・ドラッグで並べ替え" draggable onClick={() => editor.goPage?.(index)}>
      <div className="thumb-img" data-anns={anns || undefined} title={anns ? `書き込み ${anns}件` : ''}><Picture id={id} look={look} /></div>
      <div className="thumb-row">
        <input
          type="checkbox" title="抽出対象にする" aria-label={`${index + 1}ページを抽出対象にする`} checked={checked}
          onClick={(e) => e.stopPropagation()} onChange={(e) => editor.checkPage?.(id, e.target.checked)}
        />
        <span>{index + 1}</span>
        <RowButton icon="up" label="前へ移動" onClick={() => editor.movePage?.(index, index - 1)} />
        <RowButton icon="down" label="後ろへ移動" onClick={() => editor.movePage?.(index, index + 1)} />
        <RowButton icon="rotate" label="回転" onClick={() => editor.rotatePage?.(index)} />
        <RowButton icon="copy" label="このページを複製" onClick={() => editor.duplicatePage?.(index)} />
        <RowButton icon="trash" label="このページを削除" onClick={() => editor.deletePage?.(index)} />
      </div>
    </li>
  );
});
