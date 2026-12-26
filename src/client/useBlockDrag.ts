import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { editor } from './editorApi';
import type { DropAt } from './flow';
import { getUi, setUi } from './ui';

type Grabbed = { id: string; part: number }; // つかんだブロックの、つかんだ切れ端
type Held = Grabbed & {
  ids: string[]; // 一緒に動かすブロック
  slack: number; // これより動いたら、動かし始める（px）
  y0: number; // つかんだ所
  x: number; // カーソルの最後の場所
  y: number;
  moved: boolean;
  page: string | null; // カーソルの下にある、左の一覧のページ
  at: DropAt | null; // 離したら入る場所
};
export type Drag = Grabbed & { ids: string[]; dy: number; line: number | null };

const EDGE = 60; // 上下の端からここまで（px）に近づけたら、自動でスクロールする

// ブロックをつかんで並べ替える。layer は、ブロックを並べている層
export function useBlockDrag(layer: RefObject<HTMLDivElement | null>) {
  const held = useRef<Held | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const top = () => layer.current!.getBoundingClientRect().top;

  function grab(e: PointerEvent, b: Grabbed, ids: string[], slack: number) {
    layer.current!.setPointerCapture(e.pointerId);
    held.current = { id: b.id, part: b.part, ids, slack, y0: e.clientY - top(), x: e.clientX, y: e.clientY, moved: false, page: null, at: null };
  }
  function move(e: PointerEvent) {
    const h = held.current;
    if (!h) return;
    h.x = e.clientX;
    h.y = e.clientY;
    if (!h.moved && Math.abs(h.y - top() - h.y0) < h.slack) return;
    h.moved = true;
    follow();
  }
  // カーソルのいまの場所に合わせて、動かしているブロックと、入る場所の線を動かす
  function follow() {
    const h = held.current!;
    const { pages, page } = getUi();
    const over = document.elementFromPoint(h.x, h.y)?.closest<HTMLElement>('#thumbList li')?.dataset.id;
    // 左の一覧のページの上なら、そのページへ移す（同じ文書のページだけ）
    h.page = pages.find((p) => p.id === over && p.flow === pages[page - 1].flow)?.id ?? null;
    const y = h.y - top();
    const spot = h.page ? null : editor.dropSpot?.(h.ids, y);
    h.at = spot?.at ?? null;
    setUi({ dropPage: h.page });
    setDrag({ id: h.id, part: h.part, ids: h.ids, dy: y - h.y0, line: spot?.line ?? null });
  }
  function release() {
    const h = held.current;
    held.current = null;
    setUi({ dropPage: null });
    setDrag(null);
    return h;
  }
  function drop() {
    const h = release();
    if (!h) return;
    if (!h.moved) editor.selectBlock?.(h.id);
    else if (h.page) editor.sendToPage?.(h.id, h.page);
    else editor.dropBlock?.(h.id, h.at);
  }

  const moving = !!drag;
  useEffect(() => {
    if (!moving) return;
    const area = layer.current!.closest('.canvas-area')!;
    // 上下の端に近いほど、速くスクロールする
    const timer = window.setInterval(() => {
      const { y } = held.current!;
      const box = area.getBoundingClientRect();
      const up = box.top + EDGE - y, down = y - (box.bottom - EDGE);
      const depth = Math.max(up, down);
      if (depth > 0) area.scrollTop += (6 + Math.min(1, depth / EDGE) * 24) * (up > 0 ? -1 : 1);
    }, 30);
    // つかんだままスクロールしたとき（ホイールでも）、カーソルの下に付いてくるようにする
    area.addEventListener('scroll', follow);
    return () => {
      window.clearInterval(timer);
      area.removeEventListener('scroll', follow);
    };
  }, [moving]);

  return { drag, held, grab, move, drop, release };
}
