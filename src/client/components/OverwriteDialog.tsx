// 元のファイルに初めて上書きするときに確かめる
export function OverwriteDialog() {
  return (
    <dialog id="overwriteDialog" className="dialog leave">
      <h2>元のファイルに上書きしますか？</h2>
      <p className="dialog-sub">「<b id="owName"></b>」を、いまの内容で置き換えます。編集モードしたページは、文字が画像として入ります（元の文字データは残りません）。このファイルへの上書きの確認は今回だけです。</p>
      <div className="dialog-actions">
        <button id="owCancel" type="button" className="btn">キャンセル</button>
        <button id="owAs" type="button" className="btn">別の名前で保存</button>
        <button id="owOk" type="button" className="btn primary"><svg><use href="#i-save"/></svg><span>上書き保存</span></button>
      </div>
    </dialog>
  );
}
