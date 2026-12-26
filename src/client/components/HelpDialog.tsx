import { useEffect, useRef } from 'react';
import { closeHelp, useUi } from '../ui';

// ショートカットの一覧
export function HelpDialog() {
  const open = useUi().help;
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current!;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog ref={dialog} id="helpDialog" className="dialog help" onClose={closeHelp}>
      <h2>使い方とショートカット</h2>
      <div className="help-grid">
        <section>
          <h3>書き込み</h3>
          <dl>
            <dt><kbd>V</kbd></dt><dd>選択・移動（角をドラッグで大きさ変更）</dd>
            <dt><kbd>T</kbd></dt><dd>文字（クリックして入力、<kbd>Enter</kbd>で確定、<kbd>Shift</kbd>+<kbd>Enter</kbd>で改行）</dd>
            <dt><kbd>E</kbd></dt><dd>PDFの文字を書き換える（行をクリックすると、その行を白で隠して同じ位置で書き直せる）</dd>
            <dt><kbd>N</kbd></dt><dd>付箋メモ</dd>
            <dt><kbd>P</kbd> / <kbd>H</kbd></dt><dd>ペン / マーカー</dd>
            <dt><kbd>R</kbd> <kbd>O</kbd> <kbd>A</kbd></dt><dd>四角 / 丸 / 矢印</dd>
            <dt><kbd>W</kbd></dt><dd>白で隠す（見た目だけ。元の文字データは残ります）</dd>
            <dt>ダブルクリック</dt><dd>文字・メモを直す</dd>
          </dl>
          <h3>編集モード</h3>
          <dl>
            <dt><kbd>B</kbd></dt><dd>編集（段落・表を直す。文字が増えると枠が広がり、入りきらない分は次のページへ送る）</dd>
            <dt>⋮⋮ をドラッグ</dt><dd>ブロックを動かす。別のページへも動かせる（<kbd>Alt</kbd>+<kbd>↑</kbd><kbd>↓</kbd> でも）</dd>
            <dt><kbd>Enter</kbd> / <kbd>Esc</kbd></dt><dd>選んだ段落を直す / 直し終わる</dd>
            <dt><kbd>⌘</kbd><kbd>B</kbd></dt><dd>太字</dd>
            <dt><kbd>Shift</kbd>+クリック</dt><dd>ブロックをまとめて選ぶ</dd>
            <dt>リストで <kbd>Enter</kbd></dt><dd>次の項目を足す（空のまま <kbd>Enter</kbd> でリストを終わる）</dd>
            <dt>AI添削</dt><dd>Claude が直した所に色がつく。押すと変更前と理由が出る</dd>
          </dl>
        </section>
        <section>
          <h3>取り消し・コピー</h3>
          <dl>
            <dt><kbd>⌘</kbd><kbd>Z</kbd> / <kbd>⇧</kbd><kbd>⌘</kbd><kbd>Z</kbd></dt><dd>元に戻す / やり直し</dd>
            <dt><kbd>⌘</kbd><kbd>C</kbd> <kbd>⌘</kbd><kbd>V</kbd></dt><dd>コピー / 貼り付け</dd>
            <dt><kbd>⌘</kbd><kbd>D</kbd></dt><dd>複製</dd>
            <dt><kbd>Delete</kbd></dt><dd>選んだ書き込みを削除</dd>
            <dt>矢印キー</dt><dd>選んだ書き込みを少し動かす（<kbd>Shift</kbd>で大きく）</dd>
          </dl>
          <h3>表示・ファイル</h3>
          <dl>
            <dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>前 / 次のページ</dd>
            <dt><kbd>⌘</kbd><kbd>+</kbd> <kbd>⌘</kbd><kbd>−</kbd> <kbd>⌘</kbd><kbd>0</kbd></dt><dd>拡大 / 縮小 / ページ全体</dd>
            <dt><kbd>⌘</kbd><kbd>S</kbd> / <kbd>⇧</kbd><kbd>⌘</kbd><kbd>S</kbd></dt><dd>上書き保存 / 名前を付けて保存</dd>
            <dt><kbd>⌘</kbd><kbd>F</kbd></dt><dd>文字を検索</dd>
            <dt><kbd>⌘</kbd><kbd>⌥</kbd><kbd>F</kbd></dt><dd>文字を置き換える（編集モードのページと文字の書き込み）</dd>
            <dt><kbd>⌘</kbd><kbd>P</kbd></dt><dd>印刷</dd>
          </dl>
        </section>
      </div>
      <p className="dialog-note">Windows では <kbd>⌘</kbd> の代わりに <kbd>Ctrl</kbd>。作業はこのブラウザーに自動保存され、ファイルはどこにも送信されません。</p>
      <div className="dialog-actions"><button type="button" onClick={closeHelp} className="btn primary">閉じる</button></div>
    </dialog>
  );
}
