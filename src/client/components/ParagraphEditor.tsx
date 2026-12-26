import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { editor } from '../editorApi';
import type { EditingView } from '../flow';
import { FONTS } from '../fonts';
import { typeInList } from '../lists';
import { useUi } from '../ui';

function Field({ text, left, top, width, height, size, lh, font, bold, color, align }: EditingView) {
  const field = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null); // 記号や番号を入れたあとの、カーソルの位置

  // 中身に合わせて高さを変える
  useLayoutEffect(() => {
    const f = field.current!;
    f.style.height = 'auto';
    f.style.height = `${Math.max(f.scrollHeight, height)}px`;
    if (caret.current !== null) f.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  useEffect(() => {
    const f = field.current!;
    f.focus();
    f.setSelectionRange(f.value.length, f.value.length);
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    e.stopPropagation();
    const f = e.currentTarget, mod = e.metaKey || e.ctrlKey;
    if (!mod && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing && f.selectionStart === f.selectionEnd) {
      const next = typeInList(f.value, f.selectionStart, e.key);
      if (next) {
        e.preventDefault();
        caret.current = next.caret;
        editor.changeText?.(next.text);
        return;
      }
    }
    if (e.key === 'Escape' || (mod && e.key === 'Enter')) {
      e.preventDefault();
      f.blur(); // 直し終わる
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      editor.save?.();
    }
  }

  return (
    <textarea ref={field} id="flowEditor" className="flow-editor" rows={1} spellCheck={false} aria-label="段落を直す"
      value={text} onChange={(e) => editor.changeText?.(e.target.value)} onKeyDown={onKeyDown} onBlur={() => editor.endText?.()}
      style={{ left, top, width, color, textAlign: align, fontSize: size, lineHeight: lh, fontFamily: FONTS[font], fontWeight: bold ? 700 : 400 }}></textarea>
  );
}

// 編集モードで段落を直すときの入力欄。その場に重ねて、打つたびに枠の高さとページの流れを直す
export function ParagraphEditor() {
  const { editing } = useUi();
  return editing && <Field key={editing.id} {...editing} />;
}
