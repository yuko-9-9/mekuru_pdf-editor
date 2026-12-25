// はじめて使うときに下に出すヒント
export function Hint() {
  return (
    <div className="hint" id="hint" hidden>
      <span><kbd>T</kbd> 文字</span>
      <span><kbd>V</kbd> 選んでドラッグで移動</span>
      <span>ダブルクリックで文字を直す</span>
      <span><kbd>?</kbd> 使い方ガイド</span>
      <button id="hintClose" type="button" className="icon-btn small" aria-label="ヒントを閉じる"><svg><use href="#i-close"/></svg></button>
    </div>
  );
}
