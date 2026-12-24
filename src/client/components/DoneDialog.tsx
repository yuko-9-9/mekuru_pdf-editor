// 編集モードを終わる前に、保存するか確かめる
export function DoneDialog() {
  return (
    <dialog id="doneDialog" className="dialog leave">
      <h2>編集を終わりますか？</h2>
      <p className="dialog-sub"><span id="doneSum"></span>直した内容はこのブラウザーに自動で保存されています。PDFのファイルにも残すときは「保存して終わる」を押してください。</p>
      <div className="dialog-actions">
        <button id="doneCancel" type="button" className="btn">編集を続ける</button>
        <button id="doneLater" type="button" className="btn">あとで保存する</button>
        <button id="doneSave" type="button" className="btn primary"><svg><use href="#i-save"/></svg><span>保存して終わる</span></button>
      </div>
    </dialog>
  );
}
