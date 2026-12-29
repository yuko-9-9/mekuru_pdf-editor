import { setUi } from '../../ui';
import type { Flow, Mark, Text } from '../model';
import { S } from '../state';
import { flowLayout, placements } from './layout';
import { lineX, textW } from './measure';

// 添削で変わった所の印。色は、何版目で変わったかで分ける
export const VERSION_COLORS = ['#f59e0b', '#3b82f6', '#a855f7', '#10b981', '#ef4444', '#0ea5e9'];
export const markColor = (f: Flow, m: Mark) => f.versions[m.ver]?.color || VERSION_COLORS[0];
export const closeMarkPop = () => setUi({ markPop: null });

export function findMark(id: string) {
  for (const f of Object.values(S.flows)) {
    const m = f.marks.find((x) => x.id === id);
    if (m) return { f, m };
  }
  return null;
}
// 消した文字の印も外す
export function dropMarks(f: Flow, textIds: Set<string>) {
  f.marks = f.marks.filter((m) => !textIds.has(m.bid));
}
// 文字を置き換えて、同じ段落のほかの印の位置をずらす
export function replaceRange(f: Flow, t: Text, start: number, end: number, text: string) {
  t.text = t.text.slice(0, start) + text + t.text.slice(end);
  const delta = text.length - (end - start);
  f.marks = f.marks.filter((m) => m.bid !== t.id || m.end <= start || m.start >= end || (m.start === m.end && m.start === start));
  for (const m of f.marks) {
    if (m.bid !== t.id) continue;
    if (m.start >= end && !(m.start === start && m.end === start)) { m.start += delta; m.end += delta; }
  }
}

// 印の場所（pt）。1か所が2行にまたがれば2つになる。文字が消えただけの所（del）は、細い印にする
type MarkRect = { m: Mark; x: number; y: number; w: number; h: number; del: boolean };
export function markRects(f: Flow, part: number) {
  const res: MarkRect[] = [];
  if (!f.marks.length) return res;
  for (const p of (flowLayout(f)[part] ?? []).flatMap(placements)) {
    const { t } = p;
    const lh = t.size * t.lh, h = t.size * 1.2;
    for (const m of f.marks) {
      if (m.bid !== t.id) continue;
      for (let i = p.from; i < p.to; i++) {
        const { s, start, ind } = p.lines[i];
        const end = start + s.length;
        const x0 = lineX(t, s.replace(/\s+$/, ''), ind);
        const y = p.top + (i - p.from) * lh + (lh - h) / 2;
        if (m.start === m.end) {
          if (m.start >= start && m.start <= end && !(m.start === end && i + 1 < p.to && p.lines[i + 1].start === end)) {
            res.push({ m, x: x0 + textW(t, s.slice(0, m.start - start)) - 1, y, w: 2, h, del: true });
          }
          continue;
        }
        const a = Math.max(m.start, start), z = Math.min(m.end, end);
        if (a >= z) continue;
        res.push({ m, x: x0 + textW(t, s.slice(0, a - start)), y, w: Math.max(2, textW(t, s.slice(a - start, z - start))), h, del: false });
      }
    }
  }
  return res;
}
