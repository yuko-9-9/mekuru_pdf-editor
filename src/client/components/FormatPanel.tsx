import { editor } from '../editorApi';
import type { TextFormat, ToolsView } from '../flow';

type ChipProps = { name: string; on?: boolean; tip?: string; onClick: () => void };
const Chip = ({ name, on, tip, onClick }: ChipProps) => (
  <button type="button" className="chip" aria-pressed={on} data-tip={tip} onClick={onClick}>{name}</button>
);

// 文字の書式
function TextRows({ text }: { text: TextFormat }) {
  const { align, lh, size, indent, indentMin, indentMax, font, underline } = text;
  const set = editor.setTextStyle;
  const moved = Math.abs(indent) >= 0.5;
  const chars = Math.round((Math.abs(indent) / size) * 2) / 2;
  return (
    <>
      <div className="fpop-row"><span>配置</span>
        <Chip name="左" on={align === 'left'} onClick={() => set?.({ align: 'left' })} />
        <Chip name="中央" on={align === 'center'} onClick={() => set?.({ align: 'center' })} />
        <Chip name="右" on={align === 'right'} onClick={() => set?.({ align: 'right' })} />
      </div>
      <div className="fpop-row"><span>行間</span>
        {[1.2, 1.5, 1.8, 2.2].map((v) => <Chip key={v} name={`${v}`} on={Math.abs(lh - v) < 0.06} onClick={() => set?.({ lh: v })} />)}
      </div>
      <div className="fpop-row"><span>左の余白</span>
        <Chip name="−" tip="1字ぶん左へ" onClick={() => set?.({ indent: Math.max(indentMin, indent - size) })} />
        <b>{moved ? `${indent > 0 ? '' : '−'}${chars}字` : 'なし'}</b>
        <Chip name="＋" tip="1字ぶん右へ（字下げ）" onClick={() => set?.({ indent: Math.min(indentMax, indent + size) })} />
        {moved && <Chip name="元に戻す" onClick={() => set?.({ indent: 0 })} />}
      </div>
      <div className="fpop-row"><span>書体</span>
        <Chip name="ゴシック" on={font !== 'serif'} onClick={() => set?.({ font: 'sans' })} />
        <Chip name="明朝" on={font === 'serif'} onClick={() => set?.({ font: 'serif' })} />
        <Chip name="下線" on={underline} onClick={() => set?.({ underline: !underline })} />
      </div>
    </>
  );
}

// 書式・間隔・改ページのパネル
export function FormatPanel({ tools, className }: { tools: ToolsView; className: string }) {
  const { id, text, gap, hard } = tools;
  return (
    <div className={className}>
      {text && <TextRows text={text} />}
      <div className="fpop-row"><span>上の間隔</span>
        <Chip name="−" tip="せまく" onClick={() => editor.setGap?.(id, -4)} />
        <b>{`${gap}pt`}</b>
        <Chip name="＋" tip="ひろく" onClick={() => editor.setGap?.(id, 4)} />
      </div>
      <div className="fpop-row"><span>改ページ</span>
        <Chip name={hard ? 'このブロックから次のページ（外す）' : 'このブロックから次のページにする'} on={hard} onClick={() => editor.toggleHardBreak?.(id)} />
      </div>
    </div>
  );
}
