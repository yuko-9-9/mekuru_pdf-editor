import { useRef, useState, type PointerEvent } from 'react';
import type { BoxAnn } from '../annotations';
import { editor } from '../editorApi';
import type { FlowPage, FlowView } from '../flow';
import { BarButton } from './BarButton';

type Props = { a: BoxAnn; page: FlowPage; flow: FlowView; selected: boolean };

// 本文の上に重ねた画像・署名・はんこ。本文の流れとは別に、好きな位置へ動かせる
export function FloatImage({ a, page: { part, top }, flow: { width: W, height: H, zoom }, selected }: Props) {
  const from = useRef<{ x: number; y: number; resize: boolean } | null>(null);
  const [moved, setMoved] = useState<{ x: number; y: number; w: number; h: number } | null>(null); // 動かしている途中の場所
  const { x, y, w, h } = moved ?? a;

  function onPointerDown(e: PointerEvent) {
    const target = e.target as Element;
    if (e.button > 0 || target.closest('.fbar')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    from.current = { x: e.clientX, y: e.clientY, resize: !!target.closest('.fresize') };
    editor.selectFloat?.(part, a.id);
  }
  function onPointerMove(e: PointerEvent) {
    const f = from.current;
    if (!f) return;
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    if (!moved && Math.hypot(dx, dy) < 3) return;
    if (!f.resize) return setMoved({ x: a.x + dx / W, y: a.y + dy / H, w, h });
    const wide = Math.max((16 * zoom) / W, a.w + dx / W);
    setMoved({ x, y, w: wide, h: (wide * a.h) / a.w });
  }
  function end() {
    if (moved) editor.placeFloat?.(part, a.id, moved, from.current!.resize);
    from.current = null;
    setMoved(null);
  }

  const y0 = top + y * H;
  return (
    <div className={`ffloat${selected ? ' sel' : ''}`} data-ann={a.id} data-tip={selected ? undefined : 'ドラッグで好きな位置へ'} style={{ left: x * W, top: y0, width: w * W, height: h * H }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={end} onPointerCancel={end}>
      <img src={a.src} alt="" draggable={false} />
      {selected && (
        <>
          <div className={`fbar${y0 < 44 ? ' below' : ''}`}>
            <BarButton icon="copy" tip="複製" onClick={() => editor.duplicateFloat?.(part, a.id)} />
            <BarButton icon="blocks" tip="本文の流れに入れる（ブロックにする）" onClick={() => editor.floatToBlock?.(part, a.id)} />
            <BarButton icon="trash" tip="削除（Delete）" onClick={() => editor.removeFloat?.(part, a.id)} />
          </div>
          <span className="fresize" data-tip="ドラッグで大きさを変える"></span>
        </>
      )}
    </div>
  );
}
