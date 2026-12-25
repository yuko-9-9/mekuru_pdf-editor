import type { CSSProperties } from 'react';

// 書き込みツールと、色・太さ・文字の大きさ
export function Toolbar() {
  return (
    <div className="toolbar" role="toolbar" aria-label="書き込みツール">
      <div className="tool-group">
        <button type="button" data-tool="select"><svg><use href="#i-select"/></svg></button>
      </div>
      <div className="tool-group">
        <button type="button" data-tool="block"><svg><use href="#i-edit"/></svg></button>
        <button id="aiBtn" type="button" className="insert ai-btn" title="Claudeで添削・構成の見直し"><svg><use href="#i-sparkle"/></svg><span className="cap">AI添削</span></button>
      </div>
      <div className="tool-group">
        <button type="button" data-tool="text"><svg><use href="#i-text"/></svg></button>
        <button type="button" data-tool="retext"><svg><use href="#i-retext"/></svg></button>
        <button type="button" data-tool="note"><svg><use href="#i-note"/></svg></button>
        <button type="button" data-tool="pen"><svg><use href="#i-pen"/></svg></button>
        <button type="button" data-tool="hi"><svg><use href="#i-marker"/></svg></button>
      </div>
      <div className="tool-group">
        <button type="button" data-tool="rect"><svg><use href="#i-rect"/></svg></button>
        <button type="button" data-tool="ellipse"><svg><use href="#i-ellipse"/></svg></button>
        <button type="button" data-tool="arrow"><svg><use href="#i-arrow"/></svg></button>
        <button type="button" data-tool="white"><svg><use href="#i-white"/></svg></button>
      </div>
      <div className="tool-group">
        <button id="imageBtn" type="button" className="insert" title="画像を入れる"><svg><use href="#i-image"/></svg><span className="cap">画像</span></button>
        <button id="signBtn" type="button" className="insert" title="手書きの署名を入れる"><svg><use href="#i-sign"/></svg><span className="cap">署名</span></button>
        <details className="menu" id="stampMenu">
          <summary className="insert" title="はんこを押す"><svg><use href="#i-stamp"/></svg><span className="cap">はんこ</span></summary>
          <div className="menu-list stamp-list">
            <button type="button" data-stamp="承認" data-date><span className="stamp-prev">承認</span><small>日付入り</small></button>
            <button type="button" data-stamp="確認済" data-date><span className="stamp-prev">確認済</span><small>日付入り</small></button>
            <button type="button" data-stamp="受領" data-date><span className="stamp-prev">受領</span><small>日付入り</small></button>
            <button type="button" data-stamp="済"><span className="stamp-prev">済</span></button>
            <button type="button" data-stamp="至急"><span className="stamp-prev">至急</span></button>
            <hr />
            <form id="stampCustomForm" className="stamp-custom">
              <input id="stampCustom" type="text" maxLength={12} placeholder="好きな文字（例：山田）" aria-label="はんこの文字" />
              <label><input id="stampCustomDate" type="checkbox" /> 日付</label>
              <button type="submit" className="btn small primary">押す</button>
            </form>
          </div>
        </details>
      </div>
      <div className="tool-group props">
        <div className="swatches" role="group" aria-label="色">
          <button type="button" className="swatch" data-color="#e5484d" style={{ '--c': '#e5484d' } as CSSProperties} title="赤" aria-label="赤"></button>
          <button type="button" className="swatch" data-color="#f5a524" style={{ '--c': '#f5a524' } as CSSProperties} title="オレンジ" aria-label="オレンジ"></button>
          <button type="button" className="swatch" data-color="#ffdd33" style={{ '--c': '#ffdd33' } as CSSProperties} title="黄" aria-label="黄"></button>
          <button type="button" className="swatch" data-color="#30a46c" style={{ '--c': '#30a46c' } as CSSProperties} title="緑" aria-label="緑"></button>
          <button type="button" className="swatch" data-color="#0091ff" style={{ '--c': '#0091ff' } as CSSProperties} title="青" aria-label="青"></button>
          <button type="button" className="swatch" data-color="#1c2024" style={{ '--c': '#1c2024' } as CSSProperties} title="黒" aria-label="黒"></button>
          <label className="swatch custom" title="ほかの色"><input id="colorPick" type="color" defaultValue="#e5484d" aria-label="ほかの色" /></label>
        </div>
        <div className="widths prop-line" role="group" aria-label="線の太さ">
          <button type="button" data-width="1.5" title="細い" aria-label="細い"><i style={{ '--w': '2px' } as CSSProperties}></i></button>
          <button type="button" data-width="3" title="ふつう" aria-label="ふつう"><i style={{ '--w': '4px' } as CSSProperties}></i></button>
          <button type="button" data-width="6" title="太い" aria-label="太い"><i style={{ '--w': '7px' } as CSSProperties}></i></button>
        </div>
        <select id="sizeSelect" className="prop-text" aria-label="文字の大きさ" title="文字の大きさ">
          <option value="10">10pt</option>
          <option value="12">12pt</option>
          <option value="16">16pt</option>
          <option value="20">20pt</option>
          <option value="28">28pt</option>
          <option value="40">40pt</option>
        </select>
      </div>
      <div className="tool-group">
        <button id="deleteAnnBtn" type="button" title="選んだ書き込みを削除（Delete）" aria-label="選んだ書き込みを削除"><svg><use href="#i-trash"/></svg><span className="cap">削除</span></button>
      </div>
    </div>
  );
}
