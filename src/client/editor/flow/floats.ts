import type { BoxAnn } from '../../annotations';
import { say } from '../../ui';
import { commit } from '../history';
import type { Flow } from '../model';
import { scheduleSave } from '../saving';
import { drawOverlay, refreshFlow } from '../screen';
import { curFlow, newId, S, sheetAt } from '../state';
import { clamp } from '../util';
import { setCurPart } from '../zoom';
import { pageLists, putIn, setPageLists } from './contents';
import { flowLayout } from './layout';
import { refreshFlowThumbs, removeBlocks } from './sheets';
import { endText } from './text';
import { offY, partAt } from './view';

// 編集モードで、本文の上に重ねた画像。part は何ページ目か、id は書き込みの id

const find = (part: number, id: string) => {
  const f = curFlow()!, item = sheetAt(f, part)!;
  return { f, item, a: item.anns.find((x) => x.id === id) as BoxAnn };
};
export function floatChanged(f: Flow) {
  drawOverlay();
  refreshFlowThumbs(f);
  scheduleSave();
}

export function selectFloat(part: number, id: string) {
  void endText();
  S.selBlock = S.selRange = null;
  S.selAnn = id;
  setCurPart(curFlow()!, part);
  drawOverlay();
}
// 動かしたり大きさを変えたりした画像を、離した場所に置く。box は、つかんだページの中での場所
export function placeFloat(part: number, id: string, box: { x: number; y: number; w: number; h: number }, resized: boolean) {
  const { f, item, a } = find(part, id);
  commit();
  Object.assign(a, box);
  if (!resized && S.stack) {
    // 縦につないだ別のページの上で離したら、そのページへ移す
    const H = f.H * S.zoom, mid = offY(f, part) + (a.y + a.h / 2) * H;
    const next = partAt(mid), to = sheetAt(f, next);
    if (next !== part && to) {
      item.anns = item.anns.filter((x) => x !== a);
      a.y = (mid - offY(f, next)) / H - a.h / 2;
      to.anns.push(a);
      setCurPart(f, next);
    }
  }
  a.x = clamp(a.x, -a.w / 2, 1 - a.w / 2);
  a.y = clamp(a.y, -a.h / 2, 1 - a.h / 2);
  floatChanged(f);
}
export function duplicateFloat(part: number, id: string) {
  const { f, item, a } = find(part, id);
  commit();
  const copy = { ...a, id: newId('a'), x: Math.min(1 - a.w, a.x + 12 / f.W), y: Math.min(1 - a.h, a.y + 12 / f.H) };
  item.anns.push(copy);
  S.selAnn = copy.id;
  floatChanged(f);
}
export function removeFloat(part: number, id: string) {
  const { f, item, a } = find(part, id);
  commit();
  item.anns = item.anns.filter((x) => x !== a);
  S.selAnn = null;
  floatChanged(f);
}

// 本文の流れに入れる（いちばん近い段落の後ろへ）
export async function floatToBlock(part: number, id: string) {
  const { f, item, a } = find(part, id);
  commit();
  const src = newId('img');
  S.assets[src] = a.src!;
  const w = Math.min(a.w * f.W, f.right - f.left), h = (w * a.h * f.H) / (a.w * f.W);
  const b = { id: newId('b'), type: 'img' as const, src, x: Math.max(0, a.x * f.W), w, h, gap: 8 };
  item.anns = item.anns.filter((x) => x !== a);
  const frs = flowLayout(f)[part] ?? [], pages = pageLists(f);
  const after = frs.findLast((fr) => fr.y < (a.y + a.h) * f.H)?.b;
  putIn(pages, [b], after ? { page: part, after } : { page: part, before: frs[0]?.b });
  setPageLists(f, pages);
  S.selAnn = null;
  S.selBlock = b.id;
  await refreshFlow(f);
  say('本文の流れに入れました（文字が増えると一緒に動きます）');
}
// 画像のブロックを、本文から外して、いま見えている場所に重ねる
export async function blockToFloat(id: string) {
  const f = curFlow();
  if (!f) return;
  const parts = flowLayout(f), part = parts.findIndex((p) => p.some((fr) => fr.b.id === id));
  const fr = parts[part]?.find((x) => x.b.id === id), item = sheetAt(f, part);
  if (fr?.b.type !== 'img' || !item) return;
  commit();
  const { src, x, w, h } = fr.b;
  S.selAnn = newId('a');
  S.selBlock = null;
  item.anns.push({ id: S.selAnn, type: 'image', src: S.assets[src], x: x / f.W, y: fr.y / f.H, w: w / f.W, h: h / f.H });
  removeBlocks(f, new Set([id]));
  await refreshFlow(f);
  say('本文から外して、ページの上に重ねました。ドラッグで好きな位置へ');
}
