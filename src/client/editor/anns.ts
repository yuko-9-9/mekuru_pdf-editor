import { isText, lineAt, type Ann, type Point, type TextAnn } from '../annotations';
import { LINE_H } from '../fonts';
import { getUi, say, setUi, UNDO } from '../ui';
import { commit } from './history';
import { textLines } from './pdfText';
import { scheduleSave } from './saving';
import { drawOverlay, renderAll } from './screen';
import { baseName, curItem, findAnn, newId, S } from './state';
import { download, messageOf } from './util';

// ページへの書き込み

export function selectAnn(id: string | null) {
  S.selAnn = id;
  drawOverlay();
}
function changed() {
  drawOverlay();
  scheduleSave();
}
export function addAnn(a: Ann) {
  const id = newId('a');
  commit();
  curItem()!.anns.push({ ...a, id });
  if (a.type !== 'ink') S.selAnn = id; // ペンは続けて書けるように、選ばない
  changed();
}
export function changeAnn(a: Ann, first: boolean) {
  if (first) commit();
  Object.assign(findAnn(a.id)!, a);
  changed();
}
export function deleteSelectedAnn() {
  const item = curItem();
  if (!item || !S.selAnn) return;
  commit();
  item.anns = item.anns.filter((a) => a.id !== S.selAnn);
  S.selAnn = null;
  changed();
}

// 文字と付箋メモの入力。入力中の文字は ui.ts の typing に置いて、components/TextEditor が表示する
function type(a: TextAnn, retext = false) {
  S.selAnn = a.id || null;
  setUi({ typing: { ...a, size: a.size || 12, retext } });
  drawOverlay();
}
export function typeNew(kind: TextAnn['type'], [x, y]: Point) {
  type({ id: '', type: kind, x, y, text: '', color: S.color, size: kind === 'text' ? S.size : 12 });
}
export function typeIn(id: string) {
  const a = findAnn(id);
  if (a && isText(a)) type(a);
}
export function endTyping() {
  const { typing } = getUi(), item = curItem();
  if (!typing || !item) return;
  setUi({ typing: null });
  const { retext, ...a } = typing;
  const old = item.anns.filter(isText).find((x) => x.id === a.id);
  a.text = a.text.trimEnd();
  if (a.text !== (old?.text ?? '')) {
    // もとの文字の書き換えは、白で隠したときから1回で戻せるように、あらためて覚えない
    if (!retext) commit();
    if (!a.text) item.anns = item.anns.filter((x) => x !== old);
    else if (old) old.text = a.text;
    else {
      a.id = S.selAnn = newId('a');
      item.anns.push(a);
    }
    scheduleSave();
  }
  drawOverlay();
}

// PDFにもともとある文字を書き換える。その行を白で隠して、同じ位置と大きさの文字を置く
export async function retext(at: Point) {
  const item = curItem();
  if (!item) return;
  if (item.flowOf) return say('編集モードのページは「編集」ツール（B）で、段落をそのまま直せます');
  const lines = await textLines(item);
  const line = lineAt(lines, at);
  if (!line) return say(lines.length ? '書き換えたい文字の行をクリックしてください' : 'このページには書き換えられる横書きの文字が見つかりません（画像の文字や、横向きに表示している文字は直せません）');
  commit();
  const { u, v, w, h, str, size, font, W, H } = line;
  const padU = 1.5 / W, padV = 1 / H;
  item.anns.push({ id: newId('a'), type: 'white', x: u - padU, y: v - padV, w: w + padU * 2, h: h + padV * 2, color: '#ffffff' });
  // 文字の行の真ん中と、置く文字の1行目の真ん中をそろえる
  const text: TextAnn = { id: newId('a'), type: 'text', text: str, color: '#000000', size, font, x: u, y: v + h / 2 - (0.5 * LINE_H * size) / H };
  item.anns.push(text);
  scheduleSave();
  type(text, true);
}

export function clearAnns() {
  const item = curItem();
  if (!item?.anns.length) return;
  commit();
  item.anns = [];
  S.selAnn = null;
  changed();
  say(`このページの書き込みを消しました（${UNDO}戻せます）`);
}

// 書き込みだけのファイル
type AnnsFile = { pages: { key: string; anns: Ann[] }[] };
export function saveAnns() {
  const data: AnnsFile = { pages: S.pages.map(({ key, anns }) => ({ key, anns })) };
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `${baseName()}-annotations.json`);
}
export async function loadAnns(file: File) {
  try {
    const data: AnnsFile = JSON.parse(await file.text());
    const byKey = new Map(data.pages.map((p) => [p.key, p.anns]));
    const pages = S.pages.filter((p) => byKey.has(p.key));
    if (!pages.length) return say('一致するページがありません');
    commit();
    for (const p of pages) p.anns = byKey.get(p.key)!.map((a) => ({ ...a, id: a.id || newId('a') }));
    say(`${pages.length}ページ分の書き込みを読み込みました`);
    await renderAll();
    scheduleSave();
  } catch (err) {
    say(`読み込みに失敗: ${messageOf(err)}`);
  }
}
