import { editor } from '../editorApi';
import { useUi } from '../ui';

// 左のページ一覧。並んでいるページは editor.mjs が描く（React から中身を入れないこと）
export function PagesPanel() {
  const { checked } = useUi();
  return (
    <aside className="pages" aria-label="ページ一覧">
      <div className="pages-head">
        <span>ページ</span>
        <span className="pages-hint">ドラッグで並べ替え</span>
      </div>
      <ol id="thumbList"></ol>
      <div className="sel-bar" id="selBar" hidden={!checked}>
        <span id="selCount">{`${checked}ページ選択中`}</span>
        <button id="selExtractBtn" type="button" className="btn small primary" onClick={() => editor.extract?.()}><svg><use href="#i-extract"/></svg><span>抽出</span></button>
        <button id="selClearBtn" type="button" className="link-btn" onClick={() => editor.clearChecked?.()}>解除</button>
      </div>
    </aside>
  );
}
