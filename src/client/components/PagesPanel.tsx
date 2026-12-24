// 左のページ一覧。中身は editor.mjs が並べる
export function PagesPanel() {
  return (
    <aside className="pages" aria-label="ページ一覧">
      <div className="pages-head">
        <span>ページ</span>
        <span className="pages-hint">ドラッグで並べ替え</span>
      </div>
      <ol id="thumbList"></ol>
      <div className="sel-bar" id="selBar" hidden>
        <span id="selCount"></span>
        <button id="selExtractBtn" type="button" className="btn small primary"><svg><use href="#i-extract"/></svg><span>抽出</span></button>
        <button id="selClearBtn" type="button" className="link-btn">解除</button>
      </div>
    </aside>
  );
}
