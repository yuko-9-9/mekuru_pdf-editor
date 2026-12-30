import { isBox, moveAnn, type Ann } from '../annotations';
import { commit } from './history';
import { setTool } from './mode';
import { scheduleSave } from './saving';
import { drawOverlay } from './screen';
import { curItem, findAnn, newId, S, view } from './state';
import { clamp } from './util';

// 書き込みのコピーと貼り付け。W と H はコピーしたページの大きさ（pt）、n は続けて貼った回数
let clip: { a: Ann; W: number; H: number; n: number } | null = null;
const pageSize = () => ({ W: view.W / S.zoom, H: view.H / S.zoom });

// 戻り値は、コピーできたか・貼り付けたか
export function copyAnn() {
  const a = findAnn(S.selAnn);
  if (a) clip = { a: structuredClone(a), ...pageSize(), n: 0 };
  return !!a;
}
export function pasteAnn() {
  const item = curItem();
  if (!clip || !item) return false;
  const { W, H } = pageSize();
  let a: Ann = { ...structuredClone(clip.a), id: newId('a') };
  if (a.type === 'image') {
    // 形の違うページに貼っても、画像の大きさと縦横比を変えない
    const w = (a.w * clip.W) / W, h = (a.h * clip.H) / H;
    const k = Math.min(1, 1 / w, 1 / h);
    a = { ...a, w: w * k, h: h * k };
  }
  clip.n = (clip.n % 6) + 1;
  a = moveAnn(a, (12 * clip.n) / W, (12 * clip.n) / H);
  if (isBox(a)) a = { ...a, x: clamp(a.x, 0, 1 - a.w), y: clamp(a.y, 0, 1 - a.h) };
  commit();
  item.anns.push(a);
  setTool('select');
  S.selAnn = a.id;
  drawOverlay();
  scheduleSave();
  return true;
}
