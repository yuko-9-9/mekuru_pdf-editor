import { memo, useLayoutEffect, useRef } from 'react';
import type { BlockView, ToolsView } from '../flow';
import { getUi } from '../ui';
import { BlockBar, type Panel } from './BlockBar';
import { Grip } from './Grip';

// 動かしているブロックの中身。何を動かしているか見えるように、ページの絵のその部分を写す
function Ghost({ b }: { b: BlockView }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const { sheets, flow } = getUi();
    const sheet = sheets[b.part], c = canvas.current!;
    if (!sheet) return;
    const k = sheet.width / flow!.width;
    c.width = Math.max(1, Math.round(b.width * k));
    c.height = Math.max(1, Math.round(b.height * k));
    c.getContext('2d')!.drawImage(sheet, b.left * k, (b.top - flow!.pages[b.part].top) * k, b.width * k, b.height * k, 0, 0, c.width, c.height);
  }, []);
  return <canvas ref={canvas} className="fghost" />;
}

type Props = {
  b: BlockView;
  shift: number | null; // つかんで動かしている分（px）
  rest: boolean; // ページをまたぐブロックを動かしているときの、つかんでいない切れ端
  tools: ToolsView | null;
  panel: Panel['kind'] | null;
  onPanel: (panel: Panel | null) => void;
};

// 編集モードの1つのブロックの枠。中身は、下にあるページの絵に描いてある
export const FlowBlock = memo(function FlowBlock({ b, shift, rest, tools, panel, onPanel }: Props) {
  const { id, type, left, top, width, height } = b;
  const cls = [
    'fblock', type, b.hard && 'hard', b.selected && 'sel', b.multi && 'multi', b.editing && 'editing', !b.first && 'cont',
    shift !== null && 'dragging', rest && 'drag-rest',
  ];
  return (
    <div className={cls.filter(Boolean).join(' ')} data-id={id} data-part={b.part} style={{ left, top, width, height, transform: shift === null ? undefined : `translateY(${shift}px)` }}>
      {shift !== null && <Ghost b={b} />}
      <Grip />
      {tools && <BlockBar tools={tools} panel={panel} onPanel={onPanel} />}
      {type === 'img' && b.selected && !b.multi && <span className="fresize" data-tip="ドラッグで大きさを変える"></span>}
      {b.texts.map(({ id: text, selected, ...place }) => <div key={text} className={`ftext${selected ? ' sel' : ''}`} data-id={id} data-tid={text} style={place}></div>)}
      {b.cells.map(({ row, col, selected, ...place }) => (
        <div key={`${row}:${col}`} className={`ftext empty${selected ? ' sel' : ''}`} data-id={id} data-cell={`${row}:${col}`} data-tip="ダブルクリックで入力" style={place}></div>
      ))}
    </div>
  );
});
