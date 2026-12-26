import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { editor } from '../editorApi';
import { setUi, useUi } from '../ui';
import { Dialog } from './Dialog';

const close = () => setUi({ replace: false });
// 日本語の変換を決める Enter では動かさない
const onEnter = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
  e.preventDefault();
  fn();
};

// 文字の置き換え
export function ReplaceDialog() {
  const { replace: open, find, pages } = useUi();
  const [to, setTo] = useState('');
  const findInput = useRef<HTMLInputElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const count = (open && editor.countWord?.(find)) || 0;

  useEffect(() => {
    if (open) findInput.current!.select();
  }, [open]);

  function go() {
    if (!count) return;
    close();
    editor.replaceWord?.(find, to);
  }

  return (
    <Dialog open={open} onClose={close} id="replaceDialog" className="dialog replace">
      <h2>文字を置き換える</h2>
      <p className="dialog-sub">編集モードにしたページの文字と、文字の書き込みをまとめて置き換えます。</p>
      <label className="rep-field"><span>探す文字</span><input ref={findInput} id="repFind" type="text" autoComplete="off" value={find} onChange={(e) => setUi({ find: e.target.value })} onKeyDown={onEnter(() => toInput.current!.focus())} /></label>
      <label className="rep-field"><span>置き換え後</span><input ref={toInput} id="repWith" type="text" autoComplete="off" placeholder="空にすると消します" value={to} onChange={(e) => setTo(e.target.value)} onKeyDown={onEnter(go)} /></label>
      <p id="repInfo" className="rep-info">{!find ? '' : count ? `${count}か所 見つかりました` : '見つかりません'}</p>
      <p id="repNote" className="dialog-note" hidden={pages.every((p) => p.flow)}>編集モードにしていないページの元の文字は置き換えられません。先に「編集」を押してください。</p>
      <div className="dialog-actions">
        <button id="repCancel" type="button" className="btn" onClick={close}>キャンセル</button>
        <button id="repGo" type="button" className="btn primary" disabled={!count} onClick={go}>すべて置き換える</button>
      </div>
    </Dialog>
  );
}
