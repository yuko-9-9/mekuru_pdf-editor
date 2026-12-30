import type { Flow } from '../model';
import { curItem, flowOf, S } from '../state';
import { isHolder } from './contents';

// 編集モードで選んでいるもの（選ぶ操作は select.ts）
export function selectedBlock() {
  const f = flowOf(curItem());
  return (S.selBlock && f?.blocks.find((b) => b.id === S.selBlock)) || null;
}
// 選んでいる文字。ふつうの段落はそのブロック、帯はその中で最後に押した文字
export function selectedText() {
  const b = selectedBlock();
  if (!b || b.type === 'img') return null;
  return b.type === 'text' ? b : b.texts.find((t) => t.id === S.selText) || b.texts[0] || null;
}
// 選んでいる並び（Shift+クリックや「見出しの下までまとめて選ぶ」で、続けて複数選べる）
export function selectedIds(f: Flow | null) {
  if (!f || !S.selBlock) return [];
  if (S.selRange) {
    const [a, z] = S.selRange.map((id) => f.blocks.findIndex((b) => b.id === id)).sort((p, q) => p - q);
    const ids = a < 0 ? [] : f.blocks.slice(a, z + 1).map((b) => b.id);
    if (ids.includes(S.selBlock)) return ids;
    S.selRange = null;
  }
  return [S.selBlock];
}
// 操作の対象：選んでいる並びにそのブロックが含まれていれば並びごと、そうでなければそのブロックだけ
export function groupOf(f: Flow, id: string) {
  const ids = selectedIds(f);
  return ids.includes(id) ? ids : [id];
}
// そのうち、中身のあるもの（白紙のページを残しておくための空の段落は、写したり動かしたりしない）
export function blocksOf(f: Flow, id: string) {
  const ids = groupOf(f, id);
  return f.blocks.filter((b) => ids.includes(b.id) && !isHolder(b));
}
