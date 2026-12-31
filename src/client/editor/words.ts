import { isText } from '../annotations';
import { getUi, say, setUi, UNDO, type Ui } from '../ui';
import { dropHits, searchRun } from './bars';
import { textUnits } from './flow/layout';
import { dropMarks } from './flow/marks';
import { selectedIds } from './flow/selection';
import { syncFlowPages } from './flow/sheets';
import { commit } from './history';
import type { Flow } from './model';
import { goPage } from './pages';
import { pageText } from './pdf';
import { scheduleSave } from './saving';
import { render } from './screen';
import { curFlow, flowOf, S } from './state';
import { $ } from './util';

// 文字を探す・置き換える・数える

const countIn = (text: string, word: string) => (word ? text.split(word).length - 1 : 0);

export async function search() {
  dropHits();
  const run = searchRun;
  const word = getUi().searchText.trim().toLowerCase();
  if (!word || !S.pages.length) return;
  setUi({ searchInfo: '検索中…' });
  const hits: Ui['hits'] = [];
  for (const [i, p] of S.pages.entries()) {
    const count = countIn((await pageText(p)).toLowerCase(), word);
    if (run !== searchRun) return; // 新しい検索が始まったか、ページの並びが変わった
    if (count) hits.push({ id: p.key, page: i + 1, count });
  }
  setUi({ searchInfo: hits.length ? `${hits.length}ページ` : 'なし', hits });
  if (hits.length) goPage(hits[0].page - 1);
}

// 置き換えられる文字：編集モードの文字と、書き込みの文字
const editable = () => [
  ...Object.values(S.flows).flatMap((f) => textUnits(f).map(({ t }) => ({ t, f }))),
  ...S.pages.flatMap((p) => p.anns.filter(isText).map((t) => ({ t, f: null }))),
];
// 直している段落で選んだ文字か、前に探した文字を入れて開く
export function openReplace() {
  const field = S.editing && $<HTMLTextAreaElement>('flowEditor');
  const picked = field?.value.slice(field.selectionStart, field.selectionEnd) ?? '';
  const { find, searchText } = getUi();
  setUi({ replace: true, find: picked && !picked.includes('\n') ? picked : find || searchText.trim() });
}
export const countWord = (word: string) => editable().reduce((n, { t }) => n + countIn(t.text, word), 0);
export async function replaceWord(word: string, to: string) {
  commit();
  let n = 0;
  const flows = new Set<Flow>();
  for (const { t, f } of editable()) {
    const count = countIn(t.text, word);
    if (!count) continue;
    n += count;
    t.text = t.text.split(word).join(to);
    if (!f) continue;
    flows.add(f);
    dropMarks(f, new Set([t.id]));
  }
  flows.forEach(syncFlowPages);
  if (flows.size) dropHits();
  void render();
  scheduleSave();
  say(`${n}か所を置き換えました（${UNDO}元に戻せます）`);
}

export async function countText() {
  const size = (text: string) => text.replace(/\s/g, '').length;
  const sum = (texts: { text: string }[]) => texts.reduce((n, t) => n + size(t.text), 0);
  let all = sum(Object.values(S.flows).flatMap((f) => textUnits(f).map((u) => u.t)));
  for (const p of S.pages) {
    if (!flowOf(p)) all += size(await pageText(p)) + sum(p.anns.filter(isText).filter((a) => a.type === 'text'));
  }
  const f = curFlow();
  const ids = S.tool === 'block' ? selectedIds(f) : [];
  const picked = f && ids.length ? `選んだブロック ${sum(textUnits(f).filter((u) => ids.includes(u.blk.id)).map((u) => u.t)).toLocaleString()}字 ／ ` : '';
  say(`文字数（空白・改行を除く）　${picked}全体 ${all.toLocaleString()}字${picked ? '' : `・${S.pages.length}ページ`}`);
}
