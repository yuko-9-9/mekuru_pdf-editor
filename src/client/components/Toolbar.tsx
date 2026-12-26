import { useEffect, type CSSProperties } from 'react';
import { editor } from '../editorApi';
import { TOOLS, type Tool } from '../tools';
import { useUi } from '../ui';
import { useChange } from '../useChange';
import { StampMenu } from './StampMenu';

const COLORS = [['#e5484d', '赤'], ['#f5a524', 'オレンジ'], ['#ffdd33', '黄'], ['#30a46c', '緑'], ['#0091ff', '青'], ['#1c2024', '黒']];
const WIDTHS = [[1.5, '細い', 2], [3, 'ふつう', 4], [6, '太い', 7]] as const; // 太さ（pt）・名前・ボタンに描く線の太さ
const SIZES = [10, 12, 16, 20, 28, 40];

function ToolButton({ name }: { name: Tool }) {
  const { tool } = useUi();
  const t = TOOLS[name];
  return (
    <button type="button" data-tool={name} data-tip={`${t.label}（${t.key.toUpperCase()}）`} aria-label={t.label} aria-pressed={tool === name} onClick={() => editor.setTool?.(name)}>
      <svg><use href={`#i-${t.icon}`}/></svg><span className="cap">{t.short}</span>
    </button>
  );
}
const Tools = ({ names }: { names: Tool[] }) => names.map((name) => <ToolButton key={name} name={name} />);

// 「ほかの色」
function ColorPick({ color }: { color: string }) {
  const input = useChange((el) => editor.setProp?.('color', el.value));
  useEffect(() => {
    input.current!.value = /^#[0-9a-f]{6}$/i.test(color) ? color : '#000000';
  }, [input, color]);
  return <input ref={input} id="colorPick" type="color" aria-label="ほかの色" />;
}

// 書き込みツールと、色・太さ・文字の大きさ
export function Toolbar() {
  const { target, color, width, size, canDelete } = useUi();
  return (
    <div className="toolbar" role="toolbar" aria-label="書き込みツール">
      <div className="tool-group"><Tools names={['select']} /></div>
      <div className="tool-group">
        <Tools names={['block']} />
        <button id="aiBtn" type="button" className="insert ai-btn" data-tip="Claudeで添削・構成の見直し" onClick={() => editor.toggleAi?.()}><svg><use href="#i-sparkle"/></svg><span className="cap">AI添削</span></button>
      </div>
      <div className="tool-group"><Tools names={['text', 'retext', 'note', 'pen', 'hi']} /></div>
      <div className="tool-group"><Tools names={['rect', 'ellipse', 'arrow', 'white']} /></div>
      <div className="tool-group">
        <button id="imageBtn" type="button" className="insert" data-tip="画像を入れる" onClick={() => editor.pickImage?.()}><svg><use href="#i-image"/></svg><span className="cap">画像</span></button>
        <button id="signBtn" type="button" className="insert" data-tip="手書きの署名を入れる" onClick={() => editor.sign?.()}><svg><use href="#i-sign"/></svg><span className="cap">署名</span></button>
        <StampMenu />
      </div>
      <div className="tool-group props" data-target={target}>
        <div className="swatches" role="group" aria-label="色">
          {COLORS.map(([c, name]) => (
            <button key={c} type="button" className="swatch" data-color={c} style={{ '--c': c } as CSSProperties} data-tip={name} aria-label={name} aria-pressed={c === color} onClick={() => editor.setProp?.('color', c)} />
          ))}
          <label className="swatch custom" data-tip="ほかの色"><ColorPick color={color} /></label>
        </div>
        <div className="widths prop-line" role="group" aria-label="線の太さ">
          {WIDTHS.map(([w, name, line]) => (
            <button key={w} type="button" data-width={w} data-tip={name} aria-label={name} aria-pressed={w === width} onClick={() => editor.setProp?.('width', w)}><i style={{ '--w': `${line}px` } as CSSProperties}></i></button>
          ))}
        </div>
        <select id="sizeSelect" className="prop-text" aria-label="文字の大きさ" data-tip="文字の大きさ" value={size} onChange={(e) => editor.setProp?.('size', Number(e.target.value))}>
          {/* 一覧にない大きさ（元のPDFの文字など）は、選択肢を足して見せる */}
          {(SIZES.includes(size) ? SIZES : [...SIZES, size]).map((n) => <option key={n} value={n}>{`${n}pt`}</option>)}
        </select>
      </div>
      <div className="tool-group">
        <button id="deleteAnnBtn" type="button" data-tip="選んだ書き込みを削除（Delete）" aria-label="選んだ書き込みを削除" disabled={!canDelete} onClick={() => editor.deleteSelected?.()}><svg><use href="#i-trash"/></svg><span className="cap">削除</span></button>
      </div>
    </div>
  );
}
