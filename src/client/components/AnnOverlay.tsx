import { Fragment, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { drawShape, handlesOf, isBox, isDrawn, isText, lineAt, moveAnn, newShape, resizeAnn, type Ann, type Point, type TextLine } from '../annotations';
import { editor } from '../editorApi';
import { useUi } from '../ui';
import { Annotation } from './Annotation';

// 選んでいる書き込みの枠。大きさは、すぐ前に描いた形を測って決める
function Frame({ a, W, H }: { a: Ann; W: number; H: number }) {
  const frame = useRef<SVGRectElement>(null);
  useLayoutEffect(() => {
    const r = frame.current!;
    const { x, y, width, height } = (r.previousElementSibling as SVGGElement).getBBox();
    const space = isBox(a) ? 0 : 4;
    r.setAttribute('x', `${x - space}`);
    r.setAttribute('y', `${y - space}`);
    r.setAttribute('width', `${width + space * 2}`);
    r.setAttribute('height', `${height + space * 2}`);
  });
  return (
    <>
      <rect ref={frame} className="sel-box" fill="none" />
      {handlesOf(a).map(({ name, at: [u, v] }) => <circle key={name} cx={u * W} cy={v * H} r={7} className={`handle h-${name}`} data-handle={name} />)}
    </>
  );
}

type Gesture = {
  kind: 'move' | 'resize' | 'draw';
  a: Ann; // 動かす・大きさを変えるときは、始めたときの形。描くときは、いままで描いた形
  from: Point;
  handle?: string;
  moved?: boolean;
};

// 書き込みの層。描く・選ぶ・動かす・大きさを変える
export function AnnOverlay() {
  const { tool, view, anns, selAnn, typing, color, width, sheets } = useUi();
  const { w: W, h: H, zoom: z } = view;
  const svg = useRef<SVGSVGElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ id?: string; time: number }>({ time: 0 });
  const [draft, setDraft] = useState<Ann | null>(null); // 描いている途中の形
  const [line, setLine] = useState<(TextLine & { page: string }) | null>(null); // 「文字を直す」のとき、カーソルの下にある行
  const lookup = useRef(0);

  // ページの中での場所
  function at(e: PointerEvent): Point {
    const r = svg.current!.getBoundingClientRect();
    const inPage = (n: number) => Math.max(0, Math.min(1, n));
    return [inPage((e.clientX - r.left) / r.width), inPage((e.clientY - r.top) / r.height)];
  }
  function start(e: PointerEvent, g: Gesture) {
    svg.current!.setPointerCapture(e.pointerId);
    gesture.current = g;
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button > 0) return;
    if (typing) {
      editor.endTyping?.();
      return;
    }
    e.preventDefault();
    const from = at(e);
    const target = e.target as Element;
    const handle = target.closest<SVGElement>('[data-handle]')?.dataset.handle;
    const selected = anns.find((a) => a.id === selAnn);
    if (handle && selected) return start(e, { kind: 'resize', a: selected, from, handle });

    const id = target.closest<SVGElement>('[data-id]')?.dataset.id;
    const hit = anns.find((a) => a.id === id);
    // ダブルクリックか。pointerdown の detail はブラウザーによって 0 なので、自分で間隔を測る
    const twice = !!hit && lastTap.current.id === hit.id && e.timeStamp - lastTap.current.time < 450;
    lastTap.current = { id: hit?.id, time: e.timeStamp };
    if (hit && isText(hit) && (twice || tool === 'text' || tool === 'note')) return editor.typeIn?.(hit.id);
    if (tool === 'select' || (hit && hit.id === selAnn)) {
      editor.selectAnn?.(hit?.id ?? null);
      if (hit) start(e, { kind: 'move', a: hit, from });
      return;
    }

    editor.selectAnn?.(null);
    if (tool === 'text' || tool === 'note') return editor.typeNew?.(tool, from);
    if (tool === 'retext') {
      hideLine();
      return editor.retext?.(from);
    }
    const a = newShape(tool, from, color, width);
    if (!a) return;
    start(e, { kind: 'draw', a, from });
    setDraft(a);
  }

  function onPointerMove(e: PointerEvent) {
    const g = gesture.current, to = at(e);
    if (!g) {
      if (tool === 'retext' && !typing) void showLine(to);
      return;
    }
    if (g.kind === 'draw') {
      g.a = drawShape(g.a, g.from, to);
      setDraft(g.a);
      return;
    }
    const next = g.kind === 'move' ? moveAnn(g.a, to[0] - g.from[0], to[1] - g.from[1]) : resizeAnn(g.a, g.handle!, to, W, H);
    editor.changeAnn?.(next, !g.moved);
    g.moved = true;
  }
  function onPointerUp() {
    const g = gesture.current;
    onPointerCancel();
    if (g?.kind === 'draw' && isDrawn(g.a)) editor.addAnn?.(g.a);
  }
  function onPointerCancel() {
    gesture.current = null;
    setDraft(null);
  }

  async function showLine(to: Point) {
    const n = ++lookup.current;
    const hit = lineAt((await editor.textLines?.()) ?? [], to);
    if (n === lookup.current) setLine(hit ? { ...hit, page: view.id } : null);
  }
  function hideLine() {
    lookup.current++;
    setLine(null);
  }

  return (
    <svg ref={svg} id="annOverlay" data-tool={tool} viewBox={`0 0 ${W} ${H}`} style={{ width: W, height: H, display: sheets.length ? 'none' : undefined }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onPointerLeave={hideLine}>
      {anns.map((a) => a.id !== typing?.id && (
        <Fragment key={a.id}>
          <Annotation a={a} W={W} H={H} z={z} />
          {a.id === selAnn && <Frame a={a} W={W} H={H} />}
        </Fragment>
      ))}
      {draft && <Annotation a={draft} W={W} H={H} z={z} />}
      {tool === 'retext' && !typing && line?.page === view.id && <rect className="retext-hover" x={line.u * W - 2} y={line.v * H - 2} width={line.w * W + 4} height={line.h * H + 4} rx={3} />}
    </svg>
  );
}
