import { useState } from 'react';
import { editor } from '../editorApi';
import { setUi, useUi } from '../ui';
import { Dialog } from './Dialog';

const close = () => setUi({ leave: false });

// 最初の画面に戻る前に、保存するか確かめる
export function LeaveDialog() {
  const { leave } = useUi();
  const [saving, setSaving] = useState(false);

  function discard() {
    close();
    editor.leave?.();
  }
  async function save() {
    setSaving(true);
    const ok = await editor.save?.();
    setSaving(false);
    close();
    if (ok) editor.leave?.();
  }

  return (
    <Dialog open={leave} onClose={close} id="leaveDialog" className="dialog leave">
      <h2>変更を保存しますか？</h2>
      <p className="dialog-sub">最初の画面に戻ると、いま開いているPDFと書き込みはこのブラウザーから消えます。</p>
      <div className="dialog-actions">
        <button id="leaveCancel" type="button" className="btn" onClick={close}>キャンセル</button>
        <button id="leaveDiscard" type="button" className="btn danger" onClick={discard}>保存しないで戻る</button>
        <button id="leaveSave" type="button" className="btn primary" disabled={saving} onClick={save}><svg><use href="#i-download"/></svg><span>PDFを保存して戻る</span></button>
      </div>
    </Dialog>
  );
}
