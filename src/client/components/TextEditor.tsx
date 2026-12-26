import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { editor } from '../editorApi';
import { FONTS, LINE_H } from '../fonts';
import { setUi, useUi, type Typing } from '../ui';

function Field({ typing }: { typing: Typing }) {
  const { view: { w, h, zoom } } = useUi();
  const field = useRef<HTMLTextAreaElement>(null);
  const note = typing.type === 'note';
  const size = typing.size * zoom;

  // 中身に合わせて大きさを変える
  useLayoutEffect(() => {
    const f = field.current!;
    f.style.height = f.style.width = 'auto';
    f.style.height = `${f.scrollHeight}px`;
    f.style.width = `${Math.max(80, f.scrollWidth + 8)}px`;
  });
  useEffect(() => {
    const f = field.current!;
    f.focus();
    if (typing.retext) f.setSelectionRange(f.value.length, f.value.length);
    else f.select();
  }, []);

  function onKeyDown(e: KeyboardEvent) {
    e.stopPropagation();
    const save = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's';
    // Esc でも入力した内容は残す（空なら何も追加しない）
    if (!save && e.key !== 'Escape' && (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing)) return;
    e.preventDefault();
    if (save) editor.save?.();
    else editor.endTyping?.();
  }

  return (
    <textarea ref={field} id="textEditor" className={`text-editor ${typing.type}`} rows={1} spellCheck={false} aria-label="文字を入力"
      value={typing.text} onChange={(e) => setUi({ typing: { ...typing, text: e.target.value } })} onKeyDown={onKeyDown} onBlur={() => editor.endTyping?.()}
      style={{
        fontSize: size, lineHeight: LINE_H, fontFamily: FONTS[typing.font ?? 'sans'], color: note ? '#111' : typing.color,
        left: typing.x * w + (note ? 14 * zoom : 0), top: typing.y * h - (note ? size * LINE_H * 0.5 : 0),
      }}></textarea>
  );
}

// 文字と付箋メモは、押した場所でそのまま入力する
export function TextEditor() {
  const { typing } = useUi();
  return typing && <Field key={typing.id} typing={typing} />;
}
