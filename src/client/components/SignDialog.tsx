// 署名を書く
export function SignDialog() {
  return (
    <dialog id="signDialog" className="dialog">
      <h2>署名を書く</h2>
      <p className="dialog-sub">枠の中にマウスや指で書いてください。余白は自動で切り取ります。</p>
      <div className="sign-wrap">
        <canvas id="signPad" className="sign-pad"></canvas>
        <span className="sign-ph" aria-hidden="true">ここに署名</span>
        <button id="signClearBtn" type="button" className="link-btn sign-clear">書き直す</button>
      </div>
      <div className="sign-tools">
        <label className="sign-color">色 <input id="signColor" type="color" defaultValue="#1c2024" /></label>
        <label><input id="signSave" type="checkbox" defaultChecked /> この署名を保存して次も使う</label>
      </div>
      <div id="savedSignsWrap" hidden>
        <p className="dialog-label">保存した署名</p>
        <div id="savedSigns" className="saved-signs"></div>
      </div>
      <div className="dialog-actions">
        <button id="signCancelBtn" type="button" className="btn">キャンセル</button>
        <button id="signUseBtn" type="button" className="btn primary" disabled>ページに入れる</button>
      </div>
    </dialog>
  );
}
