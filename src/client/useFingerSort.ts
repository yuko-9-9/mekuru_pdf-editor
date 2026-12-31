import { useEffect, useRef, useState, type PointerEvent, type RefObject, type SyntheticEvent } from 'react';
import { editor } from './editorApi';

const HOLD = 350; // これだけ押し続けたら、つかむ（ミリ秒）
const SLIP = 8; // それより前にこれだけ動いたら、一覧のスクロールとみなす（px）
const EDGE = 48; // 一覧の端からここまで（px）に近づけたら、自動でスクロールする

type Finger = { from: number; to: number; id: number; x0: number; y0: number; x: number; y: number; scroll0: number; timer: number; held: boolean };
// つかんでいるページ（from）と、離したら入る番号（to）。moved は指に合わせてずらす幅、step は隣のページとの間隔（px）
type Lift = { from: number; to: number; moved: number; step: number };

// 指で一覧のページを長く押すと、つかんで並べ替えられる。通りすぎたページは、よけて場所をあける
export function useFingerSort(list: RefObject<HTMLOListElement | null>) {
  const [lift, setLift] = useState<Lift | null>(null);
  const finger = useRef<Finger | null>(null);
  // 狭い画面では、一覧は横に並ぶ
  const side = () => (getComputedStyle(list.current!).gridAutoFlow === 'column' ? 'Left' : 'Top');

  // 2本目の指の動きは見ない
  const mine = (e: PointerEvent) => (finger.current?.id === e.pointerId ? finger.current : null);

  function onPointerDown(e: PointerEvent) {
    const target = e.target as Element, from = Number(target.closest('li')?.dataset.i);
    if (e.pointerType === 'mouse' || !e.isPrimary || Number.isNaN(from) || target.closest('input, button')) return;
    const { clientX: x, clientY: y } = e;
    finger.current = { from, to: from, id: e.pointerId, x0: x, y0: y, x, y, scroll0: 0, timer: window.setTimeout(hold, HOLD), held: false };
  }
  function hold() {
    const f = finger.current!, ol = list.current!;
    if (ol.children.length < 2) return;
    f.held = true;
    f.scroll0 = ol[`scroll${side()}`];
    ol.setPointerCapture(f.id);
    navigator.vibrate?.(10);
    follow();
  }
  function onPointerMove(e: PointerEvent) {
    const f = mine(e);
    if (!f) return;
    f.x = e.clientX;
    f.y = e.clientY;
    if (f.held) follow();
    else if (Math.hypot(f.x - f.x0, f.y - f.y0) > SLIP) release();
  }
  // 指のいまの場所に合わせる
  function follow() {
    const f = finger.current!, ol = list.current!, s = side(), pages = ol.children as HTMLCollectionOf<HTMLElement>;
    const step = pages[1][`offset${s}`] - pages[0][`offset${s}`];
    const by = (s === 'Left' ? f.x - f.x0 : f.y - f.y0) + ol[`scroll${s}`] - f.scroll0;
    const moved = Math.min(Math.max(by, -f.from * step), (pages.length - 1 - f.from) * step); // 一覧の先頭と最後まで
    f.to = f.from + Math.round(moved / step);
    setLift({ from: f.from, to: f.to, moved, step });
  }
  function release() {
    window.clearTimeout(finger.current?.timer);
    finger.current = null;
    setLift(null);
  }
  function onPointerUp(e: PointerEvent) {
    const f = mine(e);
    if (!f) return;
    release();
    if (f.held) editor.movePage?.(f.from, f.to);
  }

  useEffect(() => {
    // つかんでいるあいだは、一覧をスクロールさせない（React の onTouchMove では止められない）
    const ol = list.current!, still = (e: TouchEvent) => {
      if (finger.current?.held) e.preventDefault();
    };
    ol.addEventListener('touchmove', still, { passive: false });
    return () => ol.removeEventListener('touchmove', still);
  }, [list]);
  const held = !!lift;
  useEffect(() => {
    if (!held) return;
    const timer = window.setInterval(() => {
      const f = finger.current!, ol = list.current!, box = ol.getBoundingClientRect(), s = side();
      const [before, after] = s === 'Left' ? [f.x - box.left, box.right - f.x] : [f.y - box.top, box.bottom - f.y];
      const by = before < EDGE ? -8 : after < EDGE ? 8 : 0;
      if (!by) return;
      ol[`scroll${s}`] += by;
      follow();
    }, 16);
    return () => window.clearInterval(timer);
  }, [held]);

  // 指で触っているあいだは、ブラウザーの長押しの動き（ドラッグやメニュー）を出さない
  const quiet = (e: SyntheticEvent) => {
    if (!finger.current) return;
    e.preventDefault();
    e.stopPropagation();
  };
  return {
    // i 番目のページをずらす幅（px）。つかんでいなければ undefined
    shift(i: number) {
      if (!lift) return undefined;
      const { from, to, moved, step } = lift;
      return i === from ? moved : i > from && i <= to ? -step : i < from && i >= to ? step : 0;
    },
    held: lift?.from,
    on: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: (e: PointerEvent) => mine(e) && release(), onDragStartCapture: quiet, onContextMenu: quiet },
  };
}
