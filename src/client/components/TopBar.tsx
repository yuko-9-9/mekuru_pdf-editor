import { openGuide } from '../ui';

// 上のバー：ファイル名、元に戻す、検索、開く・結合・「…」メニュー・保存
export function TopBar() {
  return (
    <header className="topbar">
      <a className="brand" href="./" id="homeBtn" aria-label="mekuru（最初の画面に戻る）" title="最初の画面に戻る">
        <svg className="brand-mark"><use href="#i-logo"/></svg>
        <span className="brand-name">mekuru</span>
      </a>
      <span className="doc-name" id="status">未読込</span>
      <span className="save-state" id="saveState" aria-live="polite"></span>

      <div className="top-center">
        <button id="undoBtn" type="button" className="icon-btn" title="元に戻す（⌘Z）" aria-label="元に戻す"><svg><use href="#i-undo"/></svg></button>
        <button id="redoBtn" type="button" className="icon-btn" title="やり直し（⇧⌘Z）" aria-label="やり直し"><svg><use href="#i-redo"/></svg></button>
      </div>

      <label className="search">
        <svg><use href="#i-search"/></svg>
        <input id="searchInput" type="search" placeholder="文字を検索" aria-label="文字を検索" />
        <span id="searchInfo"></span>
      </label>

      <div className="top-actions">
        <button id="helpBtn" type="button" onClick={() => openGuide()} className="icon-btn" title="使い方ガイド（?）" aria-label="使い方ガイド"><svg><use href="#i-help"/></svg></button>
        <button id="openBtn" type="button" className="btn"><svg><use href="#i-open"/></svg><span>開く</span></button>
        <button id="mergeBtn" type="button" className="btn needs-doc"><svg><use href="#i-merge"/></svg><span>結合</span></button>
        <details className="menu needs-doc">
          <summary className="icon-btn" title="その他" aria-label="その他"><svg><use href="#i-more"/></svg></summary>
          <div className="menu-list" role="menu">
            <button id="blankPageBtn" type="button" role="menuitem"><svg><use href="#i-page-plus"/></svg><span>白紙のページを追加</span></button>
            <button id="dupPageBtn" type="button" role="menuitem"><svg><use href="#i-copy"/></svg><span>このページを複製</span></button>
            <button id="convertFlowBtn" type="button" role="menuitem"><svg><use href="#i-blocks"/></svg><span>このページを編集モードにする</span><small>段落ごとに直す・並べ替える</small></button>
            <button id="revertFlowBtn" type="button" role="menuitem" hidden><svg><use href="#i-undo"/></svg><span>編集モードをやめて元に戻す</span><small>ブロックで直した内容は消えます</small></button>
            <button id="extractBtn" type="button" role="menuitem"><svg><use href="#i-extract"/></svg><span>チェックしたページを抽出</span><small>左の一覧でチェック</small></button>
            <hr />
            <button id="saveAsBtn" type="button" role="menuitem"><svg><use href="#i-save"/></svg><span>名前を付けて保存</span><small>⇧⌘S・保存先を選ぶ</small></button>
            <button id="downloadBtn" type="button" role="menuitem"><svg><use href="#i-download"/></svg><span>PDFをダウンロード</span></button>
            <button id="printBtn" type="button" role="menuitem"><svg><use href="#i-print"/></svg><span>印刷</span><small>⌘P</small></button>
            <button id="replaceBtn" type="button" role="menuitem"><svg><use href="#i-replace"/></svg><span>文字を置き換える</span><small>⌘⌥F・編集モードのページと文字の書き込み</small></button>
            <button id="pageNoBtn" type="button" role="menuitem"><svg><use href="#i-list-num"/></svg><span>ページ番号を入れる</span></button>
            <button id="countBtn" type="button" role="menuitem"><svg><use href="#i-text"/></svg><span>文字数を数える</span></button>
            <hr />
            <button id="clearAnnBtn" type="button" role="menuitem"><svg><use href="#i-sweep"/></svg><span>このページの書き込みを全部消す</span></button>
            <button id="saveAnnBtn" type="button" role="menuitem"><svg><use href="#i-save"/></svg><span>書き込みを保存（JSON）</span></button>
            <button id="loadAnnBtn" type="button" role="menuitem"><svg><use href="#i-load"/></svg><span>書き込みを読み込む</span></button>
            <hr />
            <button id="closeBtn" type="button" role="menuitem" className="danger"><svg><use href="#i-close"/></svg><span>閉じて最初の画面へ</span><small>保存するか確認します</small></button>
          </div>
        </details>
        <button id="exportBtn" type="button" className="btn primary needs-doc"><svg><use href="#i-save"/></svg><span className="long">保存</span><span className="short">保存</span></button>
      </div>
      <input id="openInput" type="file" accept="application/pdf,.pdf" hidden />
      <input id="mergeInput" type="file" accept="application/pdf,.pdf" hidden />
      <input id="annInput" type="file" accept="application/json,.json" hidden />
      <input id="imgInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden />
    </header>
  );
}
