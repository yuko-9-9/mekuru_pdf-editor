import { Fragment, memo, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import type { BoxAnn } from '../annotations';
import { editor } from '../editorApi';
import type { BlockView, FlowPage, FlowView } from '../flow';
import { getUi, openMarkPop, setUi, useUi } from '../ui';
import { useBlockDrag } from '../useBlockDrag';
import { Annotation } from './Annotation';
import type { Panel } from './BlockBar';
import { FloatImage } from './FloatImage';
import { FlowBlock } from './FlowBlock';

// ページをブロックに分けているあいだと、分けられなかったとき
function ConvertCard() {
  const { convertError, view } = useUi();
  // まだ分けていないページを開いたら、分け始める
  useEffect(() => {
    if (convertError === null) editor.convert?.();
  }, [convertError, view.id]);
  return (
    <div className="flow-convert busy">
      {convertError === null ? <><span className="spinner" aria-hidden="true"></span><strong>編集モードの準備をしています…</strong></> : (
        <>
          <svg className="fc-icon"><use href="#i-blocks"/></svg><strong>ブロックに分けられませんでした</strong><p>{convertError}</p>
          <div className="fc-actions"><button type="button" className="btn primary" onClick={() => setUi({ convertError: null })}>もう一度</button></div>
        </>
      )}
    </div>
  );
}

// ブロックの上に重ねて出すもの。文字や線の書き込みは、編集モードのあいだは見えるだけ（「選択」で動かせる）
const OnPage = memo(function OnPage({ page, flow }: { page: FlowPage; flow: FlowView }) {
  const { selAnn } = useUi();
  const { width: W, height: H, zoom } = flow;
  const images = page.anns.filter((a): a is BoxAnn => a.type === 'image');
  const others = page.anns.filter((a) => a.type !== 'image');
  return (
    <>
      {others.length > 0 && <svg className="fanns" viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ top: page.top }}>{others.map((a) => <Annotation key={a.id} a={a} W={W} H={H} z={zoom} />)}</svg>}
      {images.map((a) => <FloatImage key={a.id} a={a} page={page} flow={flow} selected={a.id === selAnn} />)}
      {page.marks.map((m, i) => {
        const { id, ...place } = m;
        return <button key={`${id}-${i}`} type="button" className="fmark" data-mark={id} title="クリックで変更前と後を見る" style={place} onClick={() => openMarkPop(m)}></button>;
      })}
    </>
  );
});

// 押しても、フォーカスは移さない（段落の入力欄を開いたり、続けてキーでブロックを動かしたりするため）
function keepFocus(e: MouseEvent) {
  if (!(e.target as Element).closest('select')) e.preventDefault();
}

function Flow({ flow }: { flow: FlowView }) {
  const { editing, reveal } = useUi();
  const { pages, tools } = flow;
  const layer = useRef<HTMLDivElement>(null);
  const { drag, held, grab, move, drop, release } = useBlockDrag(layer);
  const resize = useRef<{ id: string; x: number; width: number; moved: boolean } | null>(null); // 大きさを変えている画像
  const lastTap = useRef({ id: '', time: 0 });
  const finger = useRef<{ x: number; y: number } | null>(null); // 指で触った所
  const [panel, setPanel] = useState<Panel | null>(null);

  const blocks = pages.flatMap((p) => p.blocks);
  const chosen = blocks.filter((b) => b.selected).map((b) => b.id);

  // 同じ所を続けて押したか。pointerdown の detail はブラウザーによって 0 なので、自分で間隔を測る
  function isTwice(e: PointerEvent, id: string) {
    const last = lastTap.current;
    lastTap.current = { id, time: e.timeStamp };
    return last.id === id && e.timeStamp - last.time < 450;
  }

  function press(e: PointerEvent, tap: boolean) {
    if (e.button > 0) return;
    const target = e.target as Element;
    const grip = target.closest('.fgrip');
    if (!grip && target.closest('.fbar, .fpop, .fadd, .fmark, .ffloat')) return;
    // 入力欄にいたら抜ける。段落を直していたら、直し終わる（検索欄などにいたままだと、Delete などのキーがブロックに効かない）
    (document.activeElement as HTMLElement | null)?.blur();
    const el = target.closest<HTMLElement>('.fblock');
    const b = el && blocks.find((x) => x.id === el.dataset.id && x.part === Number(el.dataset.part));
    if (!b) {
      if (!editing) editor.clearSelection?.();
      return;
    }

    if (target.closest('.fresize')) {
      layer.current!.setPointerCapture(e.pointerId);
      resize.current = { id: b.id, x: e.clientX, width: b.width, moved: false };
      return;
    }
    const cellAt = target.closest<HTMLElement>('[data-cell]')?.dataset.cell;
    const cell = b.cells.find((c) => `${c.row}:${c.col}` === cellAt);
    if (cell) {
      const again = isTwice(e, `${b.id} ${cellAt}`) || cell.selected;
      if (again) editor.typeInCell?.(b.id, cell.row, cell.col);
      else editor.selectCell?.(b.id, cell.row, cell.col);
      return;
    }
    editor.lookAt?.(b.part);
    if (e.shiftKey && !editing && chosen.some((id) => id !== b.id)) return editor.selectTo?.(b.id);
    if (grip) return grab(e, b, b.selected ? chosen : [b.id], 0);

    // 選んであるものをもう一度押すか、ダブルクリックで、文字を直す
    const textAt = target.closest<HTMLElement>('[data-tid]')?.dataset.tid;
    const text = b.type === 'text' ? b : b.texts.find((t) => t.id === textAt);
    const twice = isTwice(e, textAt ?? b.id);
    if (text && !b.multi && (twice || text.selected)) return editor.editText?.(text.id);
    editor.selectBlock?.(b.id, textAt, twice);
    // そのままドラッグしても並べ替えられるようにする
    if (!tap) grab(e, b, b.selected && !twice ? chosen : [b.id], 6);
  }

  // 指で触ったときは、スクロールかタップか分かるまで待つ（つまみと、大きさを変える丸だけはすぐ動かす）
  function onPointerDown(e: PointerEvent) {
    if (e.pointerType !== 'touch' || (e.target as Element).closest('.fgrip, .fresize')) return press(e, false);
    finger.current = e.isPrimary ? { x: e.clientX, y: e.clientY } : null;
  }
  function onPointerMove(e: PointerEvent) {
    const r = resize.current;
    if (!r) return move(e);
    editor.resizeImage?.(r.id, (r.width + e.clientX - r.x) / flow.zoom, !r.moved);
    r.moved = true;
  }
  function onPointerUp(e: PointerEvent) {
    const f = finger.current;
    finger.current = resize.current = null;
    if (f && Math.hypot(e.clientX - f.x, e.clientY - f.y) < 10) press(e, true);
    else drop();
  }
  function onPointerCancel() {
    finger.current = resize.current = null;
    release();
  }

  // スクロールに合わせて、いま見ているページの番号を変える。ブロックを動かしているときと、直しているときは変えない
  useEffect(() => {
    const area = layer.current!.closest('.canvas-area')!;
    const onScroll = () => {
      if (!held.current && !getUi().editing) editor.followScroll?.();
    };
    area.addEventListener('scroll', onScroll, { passive: true });
    return () => area.removeEventListener('scroll', onScroll);
  }, []);
  // 動かしたり足したりしたブロックや、一覧から選んだ印を、見えるところまでスクロールする
  useEffect(() => {
    if (!reveal) return;
    layer.current!.querySelector(`.fblock[data-id="${reveal}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    layer.current!.querySelector(`[data-mark="${reveal}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setUi({ reveal: null });
  }, [reveal]);
  // 選ぶのをやめたら、書式などのパネルも閉じる
  const closed = !tools && !editing;
  useEffect(() => {
    if (closed) setPanel(null);
  }, [closed]);

  function block(b: BlockView) {
    const moving = !!drag?.ids.includes(b.id);
    const rest = moving && b.id === drag!.id && b.part !== drag!.part;
    const mine = b.first && tools?.id === b.id;
    return (
      <FlowBlock key={`${b.id}-${b.part}`} b={b} shift={moving && !rest ? drag!.dy : null} rest={rest} tools={mine ? tools : null}
        panel={mine && panel?.id === b.id ? panel.kind : null} onPanel={setPanel} />
    );
  }

  return (
    <div ref={layer} id="flowLayer" onMouseDown={keepFocus} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}>
      {pages.map((page) => (
        <Fragment key={page.part}>
          {page.blocks.map(block)}
          <OnPage page={page} flow={flow} />
          {page.adds.map(({ after, empty, left, top }) => (
            <button key={after} type="button" className={empty ? 'fadd empty' : 'fadd'} style={{ left, top }} onClick={() => editor.addBlockAfter?.(after)}>
              <svg><use href="#i-plus"/></svg><span>{empty ? 'クリックして文字を入力' : '段落を足す'}</span>
            </button>
          ))}
        </Fragment>
      ))}
      {drag?.line != null && <div className="fdrop" style={{ top: drag.line }}></div>}
    </div>
  );
}

// 編集モードの層。ブロックを選ぶ・直す・並べ替える
export function FlowLayer() {
  const { tool, pages, flow } = useUi();
  if (tool !== 'block' || !pages.length) return null;
  return flow ? <Flow flow={flow} /> : <div id="flowLayer"><ConvertCard /></div>;
}
