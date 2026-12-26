import type { FormEvent } from 'react';
import { editor } from '../editorApi';
import { Menu } from './Menu';

const STAMPS = [['承認', true], ['確認済', true], ['受領', true], ['済', false], ['至急', false]] as const; // 文字と、日付を入れるか

// 好きな文字のはんこ
function onSubmit(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const form = e.currentTarget;
  const data = new FormData(form);
  const text = String(data.get('text')).trim();
  if (!text) return;
  editor.stamp?.(text, data.has('dated'));
  form.closest('details')!.open = false;
}

export function StampMenu() {
  return (
    <Menu id="stampMenu" buttonClass="insert" tip="はんこを押す" listClass="stamp-list" fixed button={<><svg><use href="#i-stamp"/></svg><span className="cap">はんこ</span></>}>
      {STAMPS.map(([text, dated]) => (
        <button key={text} type="button" data-stamp={text} onClick={() => editor.stamp?.(text, dated)}>
          <span className="stamp-prev">{text}</span>{dated && <small>日付入り</small>}
        </button>
      ))}
      <hr />
      <form id="stampCustomForm" className="stamp-custom" onSubmit={onSubmit}>
        <input id="stampCustom" name="text" type="text" maxLength={12} placeholder="好きな文字（例：山田）" aria-label="はんこの文字" />
        <label><input id="stampCustomDate" name="dated" type="checkbox" /> 日付</label>
        <button type="submit" className="btn small primary">押す</button>
      </form>
    </Menu>
  );
}
