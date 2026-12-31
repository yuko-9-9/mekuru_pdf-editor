import { memo, useEffect, useRef, type CSSProperties } from 'react';
import { editor } from '../editorApi';
import { touch, type PageInfo } from '../ui';
import { IconButton } from './IconButton';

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

type Props = PageInfo & {
  index: number;
  current: boolean;
  marks: string; // ドラッグ中の目印
  shift?: number; // 指で並べ替えているときに、ずらす幅（px）
  onMore: () => void; // このページの操作を下に出す
};

// 左の一覧の1ページ
export const Thumb = memo(function Thumb({ id, anns, checked, look, index, current, marks, shift, onMore }: Props) {
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (current) item.current!.scrollIntoView({ block: 'nearest' });
  }, [current, index]);

  return (
    <li
      ref={item} data-i={index} data-id={id} className={`${current ? 'cur ' : ''}${marks}`.trim()} style={shift === undefined ? undefined : { '--shift': `${shift}px` } as CSSProperties}
      title="クリックで表示・ドラッグで並べ替え" draggable={!touch} onClick={() => editor.goPage?.(index)}
    >
      <div className="thumb-img" data-anns={anns || undefined} title={anns ? `書き込み ${anns}件` : ''}><Picture id={id} look={look} /></div>
      <div className="thumb-row">
        <input
          type="checkbox" title="抽出対象にする" aria-label={`${index + 1}ページを抽出対象にする`} checked={checked}
          onClick={(e) => e.stopPropagation()} onChange={(e) => editor.checkPage?.(id, e.target.checked)}
        />
        <span>{index + 1}</span>
        <IconButton icon="up" label="前へ移動" onClick={() => editor.movePage?.(index, index - 1)} />
        <IconButton icon="down" label="後ろへ移動" onClick={() => editor.movePage?.(index, index + 1)} />
        <IconButton icon="rotate" label="回転" onClick={() => editor.rotatePage?.(index)} />
        <IconButton icon="copy" label="このページを複製" onClick={() => editor.duplicatePage?.(index)} />
        <IconButton icon="trash" label="このページを削除" onClick={() => editor.deletePage?.(index)} />
        {current && <IconButton icon="more" label="このページの操作" className="more" onClick={onMore} />}
      </div>
    </li>
  );
});
