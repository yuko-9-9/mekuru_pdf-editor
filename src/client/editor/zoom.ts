import { syncUi } from './bars';
import { partAt } from './flow/view';
import { getPage, viewportOf } from './pdf';
import { scheduleSave } from './saving';
import { render } from './screen';
import { curItem, S, sheetIndex, view } from './state';
import { $, clamp } from './util';

// 拡大縮小と、スクロール

const area = () => $('pageWrap').parentElement!;
// 見えている所の真ん中が、ページの左上からどれだけ離れているか（px）と、ページの大きさ。縦につないでいるときは、つないだ全体で測る
export function middle() {
  const a = area().getBoundingClientRect(), p = $('pageWrap').getBoundingClientRect();
  return { x: a.left + a.width / 2 - p.left, y: a.top + a.height / 2 - p.top, w: p.width, h: p.height };
}

// 倍率を変える。真ん中に見えていた所が、そのまま真ん中に残るようにする
export async function setZoom(zoom: number) {
  if (!S.pages.length) return;
  const was = middle();
  S.zoom = clamp(Math.round(zoom * 100) / 100, 0.3, 4);
  await render();
  const now = middle();
  area().scrollBy((was.x / was.w) * now.w - now.x, (was.y / was.h) * now.h - now.y);
  scheduleSave();
}
export const zoomIn = () => setZoom(S.zoom * 1.2);
export const zoomOut = () => setZoom(S.zoom / 1.2);
// ページの幅か、ページ全体が入りきる倍率にする（描き直しは、呼んだ側で）
export async function fit(to: 'width' | 'page') {
  const item = curItem();
  if (!item) return;
  const page = viewportOf(await getPage(item), item, 1);
  const css = getComputedStyle(area());
  const w = area().clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  const h = area().clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
  const wide = Math.min(w, 1000) / page.width;
  S.zoom = clamp(to === 'width' ? wide : Math.min(wide, h / page.height), 0.3, 4);
}
export async function fitWidth() {
  await fit('width');
  await setZoom(S.zoom);
}
export async function fitPage() {
  await fit('page');
  await setZoom(S.zoom);
  scrollToPage();
}

// 編集モードで、縦につないだ part ページ目に移って、その頭までスクロールする
let moving = 0; // いつまで、動いている途中とみなすか
export function scrollToPart(part: number, smooth = false) {
  if (!S.stack) return;
  setCurPart(S.stack, part);
  moving = performance.now() + (smooth ? 700 : 100);
  const top = $('pageWrap').getBoundingClientRect().top - area().getBoundingClientRect().top + (S.stack.tops[part] ?? 0);
  area().scrollTo({ top: area().scrollTop + top - 12, behavior: smooth ? 'smooth' : 'auto' });
}
// いま見ているページの頭まで
export function scrollToPage(smooth = false) {
  const item = curItem();
  if (item?.flowOf && item.flowOf === S.stack?.id) scrollToPart(item.part, smooth);
}
// いま見ているページを、同じ文書の part ページ目に変える（スクロールはしない）
export function setCurPart(f: { id: string }, part: number) {
  const i = sheetIndex(f, part);
  if (i < 0 || i === S.cur) return;
  S.cur = i;
  syncUi();
}
// スクロールした場所に合わせて、いま見ているページを変える。いまのページが全部見えているあいだと、ページの頭まで動いている途中は、そのまま
// （小さく表示しているときに、一覧で選んだページから、となりのページへ移ってしまわないように）
export function followScroll() {
  if (!S.stack || performance.now() < moving) return;
  const item = curItem(), { y } = middle(), half = area().clientHeight / 2;
  const top = item?.flowOf === S.stack.id ? S.stack.tops[item.part] : NaN;
  if (top >= y - half && top + view.H <= y + half) return;
  setCurPart(S.stack, partAt(y));
}
