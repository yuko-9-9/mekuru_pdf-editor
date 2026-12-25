// ページを描く所。絵・書き込み・編集モードの層を重ねる（中身は editor.mjs が描く）
export function PageCanvas() {
  return (
    <div id="pageWrap">
      <canvas id="pdfCanvas"></canvas>
      <div id="flowStack" hidden></div>
      <svg id="annOverlay"></svg>
      <textarea id="textEditor" className="text-editor" rows={1} spellCheck={false} hidden aria-label="文字を入力"></textarea>
      <div id="flowLayer" hidden></div>
      <textarea id="flowEditor" className="flow-editor" rows={1} spellCheck={false} hidden aria-label="段落を直す"></textarea>
      <div id="pageNos" aria-hidden="true"></div>
      <div id="markPop" className="mark-pop" role="dialog" aria-label="添削の変更点" hidden></div>
    </div>
  );
}
