import { answerOverwrite, useUi } from '../ui';
import { Dialog } from './Dialog';

// 元のファイルに初めて上書きするときに確かめる
export function OverwriteDialog() {
  const { overwrite } = useUi();
  return (
    <Dialog open={overwrite !== null} onClose={() => answerOverwrite(null)} id="overwriteDialog" className="dialog leave">
      <h2>元のファイルに上書きしますか？</h2>
      <p className="dialog-sub">「<b id="owName">{overwrite}</b>」を、いまの内容で置き換えます。編集モードしたページは、文字が画像として入ります（元の文字データは残りません）。このファイルへの上書きの確認は今回だけです。</p>
      <div className="dialog-actions">
        <button id="owCancel" type="button" className="btn" onClick={() => answerOverwrite(null)}>キャンセル</button>
        <button id="owAs" type="button" className="btn" onClick={() => answerOverwrite('as')}>別の名前で保存</button>
        <button id="owOk" type="button" className="btn primary" onClick={() => answerOverwrite('ok')}><svg><use href="#i-save"/></svg><span>上書き保存</span></button>
      </div>
    </Dialog>
  );
}
