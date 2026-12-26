import { editor } from '../editorApi';
import { setUi, useUi } from '../ui';
import { Dialog } from './Dialog';

const close = () => setUi({ done: null });

function later() {
  close();
  editor.endEdit?.('編集を終わりました（内容はこのブラウザーに保存されています）');
}
async function save() {
  close();
  if (await editor.save?.()) editor.endEdit?.('保存して、編集を終わりました');
}

// 編集モードを終わる前に、保存するか確かめる
export function DoneDialog() {
  const { done } = useUi();
  return (
    <Dialog open={done !== null} onClose={close} id="doneDialog" className="dialog leave">
      <h2>編集を終わりますか？</h2>
      <p className="dialog-sub">{done ? `直した文字は ${done} か所です。` : ''}直した内容はこのブラウザーに自動で保存されています。PDFのファイルにも残すときは「保存して終わる」を押してください。</p>
      <div className="dialog-actions">
        <button id="doneCancel" type="button" className="btn" onClick={close}>編集を続ける</button>
        <button id="doneLater" type="button" className="btn" onClick={later}>あとで保存する</button>
        <button id="doneSave" type="button" className="btn primary" onClick={save}><svg><use href="#i-save"/></svg><span>保存して終わる</span></button>
      </div>
    </Dialog>
  );
}
