import type { Flow } from '../model';
import { S } from '../state';
import { textUnits } from './layout';
import { edited } from './measure';

// 編集モードに入ってから、直したかどうか（「終わる」で、保存するか聞くため）

// 中身の控え。直すと変わる
const signOf = (f: Flow) => JSON.stringify(f.blocks.map((b) => [
  b.id, b.gap, b.lead || 0, !!b.breakBefore, !!b.hardBreak, b.w,
  b.type === 'text' ? [b.text, b.size, b.bold, b.level, b.align, b.lh, b.font, b.underline, b.color] : [b.src, b.type === 'band' && b.texts],
]));
export function startEditing() {
  S.start = {};
  for (const f of Object.values(S.flows)) S.start[f.id] = signOf(f);
}
export const isDirty = (f: Flow) => !!S.start && f.id in S.start && S.start[f.id] !== signOf(f);
// 編集モードのまま増えた文書。dirty は、もう直した所があるとき
export function noteStart(f: Flow, dirty = false) {
  if (S.start) S.start[f.id] = dirty ? '' : signOf(f);
}

const editedTexts = (f: Flow) => textUnits(f).filter(({ t }) => t.orig == null || edited(t));
export const countEdited = () => Object.values(S.flows).reduce((n, f) => n + editedTexts(f).length, 0);
// 前からあった文書は中身を比べ、編集モードに入ってから増えた文書は、直した文字があるかで見る
export function hasChanges() {
  const start = S.start ?? {};
  return Object.keys(start).some((id) => !S.flows[id] || signOf(S.flows[id]) !== start[id])
    || Object.values(S.flows).some((f) => !(f.id in start) && editedTexts(f).length > 0);
}
