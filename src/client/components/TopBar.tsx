import type { ChangeEvent, ReactNode } from 'react';
import { editor } from '../editorApi';
import { canPick, openGuide, setUi, useUi } from '../ui';
import { Menu } from './Menu';

// 選んだファイルを渡す。同じファイルをもう一度選んでも動くように、選んだ内容は消しておく
const pick = (use: (file: File) => void) => (e: ChangeEvent<HTMLInputElement>) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) use(file);
};

type ItemProps = { id: string; icon: string; note?: string; danger?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode };
const Item = ({ id, icon, note, danger, disabled, onClick, children }: ItemProps) => (
  <button id={id} type="button" role="menuitem" className={danger ? 'danger' : undefined} disabled={disabled} onClick={onClick}>
    <svg><use href={`#i-${icon}`}/></svg><span>{children}</span>{note && <small>{note}</small>}
  </button>
);

// 「…」メニュー
function MoreMenu() {
  const { pages, page, pageNo } = useUi();
  const checked = pages.filter((p) => p.checked).length;
  return (
    <Menu className="needs-doc" buttonClass="icon-btn" tip="その他" label="その他" role="menu" button={<svg><use href="#i-more"/></svg>}>
      <Item id="blankPageBtn" icon="page-plus" onClick={() => editor.addBlankPage?.()}>白紙のページを追加</Item>
      <Item id="dupPageBtn" icon="copy" onClick={() => editor.duplicatePage?.(page - 1)}>このページを複製</Item>
      {pages[page - 1]?.flow
        ? <Item id="revertFlowBtn" icon="undo" note="ブロックで直した内容は消えます" onClick={() => editor.revertEdit?.()}>編集モードをやめて元に戻す</Item>
        : <Item id="convertFlowBtn" icon="blocks" note="段落ごとに直す・並べ替える" onClick={() => editor.startEdit?.()}>編集モードにする</Item>}
      <Item id="extractBtn" icon="extract" note="左の一覧でチェック" disabled={!checked} onClick={() => editor.extract?.()}>{`チェックしたページを抽出（${checked}）`}</Item>
      <hr />
      {canPick && <Item id="saveAsBtn" icon="save" note="⇧⌘S・保存先を選ぶ" onClick={() => editor.saveAs?.()}>名前を付けて保存</Item>}
      <Item id="downloadBtn" icon="download" onClick={() => editor.download?.()}>PDFをダウンロード</Item>
      <Item id="printBtn" icon="print" note="⌘P" onClick={() => editor.print?.()}>印刷</Item>
      <Item id="replaceBtn" icon="replace" note="⌘⌥F・編集モードのページと文字の書き込み" onClick={() => editor.replaceText?.()}>文字を置き換える</Item>
      <Item id="pageNoBtn" icon="list-num" onClick={() => editor.togglePageNo?.()}>{pageNo ? 'ページ番号を外す' : 'ページ番号を入れる'}</Item>
      <Item id="countBtn" icon="text" onClick={() => editor.countText?.()}>文字数を数える</Item>
      <hr />
      <Item id="clearAnnBtn" icon="sweep" onClick={() => editor.clearAnns?.()}>このページの書き込みを全部消す</Item>
      <Item id="saveAnnBtn" icon="save" onClick={() => editor.saveAnns?.()}>書き込みを保存（JSON）</Item>
      <Item id="loadAnnBtn" icon="load" onClick={() => editor.loadAnns?.()}>書き込みを読み込む</Item>
      <hr />
      <Item id="closeBtn" icon="close" note="保存するか確認します" danger onClick={() => editor.home?.()}>閉じて最初の画面へ</Item>
    </Menu>
  );
}

function SaveButton() {
  const { file } = useUi();
  const tip = !canPick ? 'PDFをダウンロード（⌘S）' : file ? `「${file}」に上書き保存（⌘S）` : '保存先を選んで保存（⌘S）';
  return (
    <button id="exportBtn" type="button" className="btn primary needs-doc" data-tip={tip} onClick={() => editor.save?.()}>
      <svg><use href="#i-save"/></svg><span className="long">{canPick ? '保存' : 'PDFを書き出す'}</span><span className="short">{canPick ? '保存' : '書き出す'}</span>
    </button>
  );
}

// 上のバー：ファイル名、元に戻す、検索、開く・結合・「…」メニュー・保存
export function TopBar() {
  const { doc, saved, canUndo, canRedo, searchText, searchInfo } = useUi();
  return (
    <header className="topbar">
      <a className="brand" href="./" id="homeBtn" aria-label="mekuru（最初の画面に戻る）" data-tip="最初の画面に戻る" onClick={(e) => { e.preventDefault(); editor.home?.(); }}>
        <svg className="brand-mark"><use href="#i-logo"/></svg>
        <span className="brand-name">mekuru</span>
      </a>
      <span className="doc-name" id="status" title={doc || undefined}>{doc}</span>
      <span className="save-state" id="saveState" aria-live="polite">{saved}</span>

      <div className="top-center">
        <button id="undoBtn" type="button" className="icon-btn" data-tip="元に戻す（⌘Z）" aria-label="元に戻す" disabled={!canUndo} onClick={() => editor.undo?.()}><svg><use href="#i-undo"/></svg></button>
        <button id="redoBtn" type="button" className="icon-btn" data-tip="やり直し（⇧⌘Z）" aria-label="やり直し" disabled={!canRedo} onClick={() => editor.redo?.()}><svg><use href="#i-redo"/></svg></button>
      </div>

      <label className="search">
        <svg><use href="#i-search"/></svg>
        <input
          id="searchInput" type="search" placeholder="文字を検索" aria-label="文字を検索"
          value={searchText} onKeyDown={(e) => { if (e.key === 'Enter') editor.search?.(); }}
          onChange={(e) => { setUi({ searchText: e.target.value }); if (!e.target.value) editor.search?.(); }}
        />
        <span id="searchInfo">{searchInfo}</span>
      </label>

      <div className="top-actions">
        <button id="helpBtn" type="button" onClick={() => openGuide()} className="icon-btn" data-tip="使い方ガイド（?）" aria-label="使い方ガイド"><svg><use href="#i-help"/></svg></button>
        <button id="openBtn" type="button" className="btn" onClick={() => editor.open?.()}><svg><use href="#i-open"/></svg><span>開く</span></button>
        <button id="mergeBtn" type="button" className="btn needs-doc" onClick={() => editor.merge?.()}><svg><use href="#i-merge"/></svg><span>結合</span></button>
        <MoreMenu />
        <SaveButton />
      </div>
      <input id="openInput" type="file" accept="application/pdf,.pdf" hidden onChange={pick((f) => editor.openFile?.(f))} />
      <input id="mergeInput" type="file" accept="application/pdf,.pdf" hidden onChange={pick((f) => editor.mergeFile?.(f))} />
      <input id="annInput" type="file" accept="application/json,.json" hidden onChange={pick((f) => editor.annsFile?.(f))} />
      <input id="imgInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={pick((f) => editor.imageFile?.(f))} />
    </header>
  );
}
