// 下の表示バー：ページ送り、拡大・縮小、回転
export function ViewBar() {
  return (
    <div className="viewbar" aria-label="表示">
      <button id="prevBtn" type="button" className="icon-btn" title="前のページ（←）" aria-label="前のページ"><svg><use href="#i-prev"/></svg></button>
      <label className="page-num"><input id="pageInput" type="number" min="1" defaultValue="1" aria-label="ページ番号" /><span>/ <span id="pageTotal">0</span></span></label>
      <button id="nextBtn" type="button" className="icon-btn" title="次のページ（→）" aria-label="次のページ"><svg><use href="#i-next"/></svg></button>
      <span className="sep"></span>
      <button id="zoomOutBtn" type="button" className="icon-btn" title="縮小（⌘−）" aria-label="縮小"><svg><use href="#i-minus"/></svg></button>
      <span id="zoomLabel">100%</span>
      <button id="zoomInBtn" type="button" className="icon-btn" title="拡大（⌘＋）" aria-label="拡大"><svg><use href="#i-plus"/></svg></button>
      <button id="fitBtn" type="button" className="icon-btn" title="幅に合わせる" aria-label="幅に合わせる"><svg><use href="#i-fit"/></svg></button>
      <button id="fitPageBtn" type="button" className="icon-btn" title="ページ全体を表示（⌘0）" aria-label="ページ全体を表示"><svg><use href="#i-fit-page"/></svg></button>
      <span className="sep"></span>
      <button id="rotateBtn" type="button" className="icon-btn" title="このページを回転" aria-label="このページを回転"><svg><use href="#i-rotate"/></svg></button>
    </div>
  );
}
