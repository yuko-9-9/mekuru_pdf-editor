// 文字の置き換え
export function ReplaceDialog() {
  return (
    <dialog id="replaceDialog" className="dialog replace">
      <h2>文字を置き換える</h2>
      <p className="dialog-sub">編集モードにしたページの文字と、文字の書き込みをまとめて置き換えます。</p>
      <label className="rep-field"><span>探す文字</span><input id="repFind" type="text" autoComplete="off" /></label>
      <label className="rep-field"><span>置き換え後</span><input id="repWith" type="text" autoComplete="off" placeholder="空にすると消します" /></label>
      <p id="repInfo" className="rep-info"></p>
      <p id="repNote" className="dialog-note" hidden>編集モードにしていないページの元の文字は置き換えられません。そのページはメニューの「このページを編集モードにする」を先に押してください。</p>
      <div className="dialog-actions">
        <button id="repCancel" type="button" className="btn">キャンセル</button>
        <button id="repGo" type="button" className="btn primary" disabled>すべて置き換える</button>
      </div>
    </dialog>
  );
}
