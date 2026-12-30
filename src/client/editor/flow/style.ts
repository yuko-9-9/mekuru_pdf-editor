import type { TextStyle } from '../../flow';
import { toggleList } from '../../lists';
import { say } from '../../ui';
import { commit } from '../history';
import { refreshFlow } from '../screen';
import { curFlow, S } from '../state';
import { clamp } from '../util';
import { scrollToPart } from '../zoom';
import { gapKey, indentRange, LEVEL_SIZE } from './format';
import { bodySize, flowLayout, partOf } from './layout';
import { dropMarks } from './marks';
import { selectedText } from './selection';

// 選んでいる文字の書式を変える。表などの帯の中の文字も変えられる
export async function setTextStyle({ level, list, indent, ...style }: TextStyle) {
  const f = curFlow(), t = selectedText();
  if (!f || !t) return;
  commit();
  if (t.n0 != null) t.h0 ??= t.n0 * t.size * t.lh;
  if (level) {
    t.level = level;
    t.size = Math.round(bodySize(f) * LEVEL_SIZE[level] * 2) / 2;
    t.bold = level !== 'p';
    t.lh = level === 'p' ? clamp(t.lh, 1.5, 1.9) : Math.min(t.lh, 1.45);
  }
  Object.assign(t, style);
  if (list) {
    t.text = toggleList(t.text, list);
    dropMarks(f, new Set([t.id]));
  }
  if (indent != null) {
    // 左の余白は、元の位置からずらした量で持つ。右の端はそのままで、幅を詰める
    t.x0 ??= t.x;
    t.w0 ??= t.w;
    const [min, max] = indentRange(f, t);
    t.indent = clamp(indent, min, max);
    t.x = t.x0 + t.indent;
    t.w = t.w0 - t.indent;
  }
  if (t.orig != null) t.restyled = true;
  await refreshFlow(f);
}

// 上の間隔
export async function setGap(id: string, by: number) {
  const f = curFlow(), b = f?.blocks.find((x) => x.id === id);
  if (!f || !b) return;
  const key = gapKey(f, b), was = b[key] || 0;
  const gap = Math.max(0, Math.round((was + by) * 2) / 2);
  if (gap === was) return say(key === 'lead' ? 'ページのいちばん上です' : '上との間隔はもう0です');
  commit();
  b[key] = gap;
  S.selBlock = id;
  await refreshFlow(f);
  say(`上との間隔：${Math.round(gap)}pt`);
}

export async function toggleHardBreak(id: string) {
  const f = curFlow(), b = f?.blocks.find((x) => x.id === id);
  if (!f || !b) return;
  commit();
  b.hardBreak = !b.hardBreak;
  await refreshFlow(f);
  scrollToPart(partOf(flowLayout(f), b), true); // 動いた先のページを見せる
  say(b.hardBreak ? '改ページを入れました（このブロックから次のページ）' : '改ページを外しました');
}
