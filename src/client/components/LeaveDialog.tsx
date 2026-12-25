// 最初の画面に戻る前に、保存するか確かめる
export function LeaveDialog() {
  return (
    <dialog id="leaveDialog" className="dialog leave">
      <h2>変更を保存しますか？</h2>
      <p className="dialog-sub">最初の画面に戻ると、いま開いているPDFと書き込みはこのブラウザーから消えます。</p>
      <div className="dialog-actions">
        <button id="leaveCancel" type="button" className="btn">キャンセル</button>
        <button id="leaveDiscard" type="button" className="btn danger">保存しないで戻る</button>
        <button id="leaveSave" type="button" className="btn primary"><svg><use href="#i-download"/></svg><span>PDFを保存して戻る</span></button>
      </div>
    </dialog>
  );
}
