import { getUi, say, setUi } from '../../ui';
import { endTyping } from '../anns';
import { commit } from '../history';
import type { Flow, Page } from '../model';
import { scheduleSave, setSaved } from '../saving';
import { renderAll } from '../screen';
import { curItem, newId, S, stayAt } from '../state';
import { clamp, median, messageOf } from '../util';
import { scrollToPage } from '../zoom';
import { analyzePage, type Analysis } from './analyze';
import { noteStart } from './changed';
import { newHolder } from './contents';
import { flowLayout, starts } from './layout';
import { joinFlows, newSheetPage, syncFlowPages } from './sheets';

// ページをブロックに分けて、編集モードのページに替える

type Found = { item: Page; i: number; r: Analysis };
export async function convertToFlow(items: Page[]) {
  endTyping();
  if (!items.length) return;
  setSaved('ブロックに分けています…');
  const done = new Map<string, Analysis>();
  for (const item of items) {
    if (items.length > 1) setSaved(`ブロックに分けています… ${done.size + 1} / ${items.length}`);
    done.set(item.key, await analyzePage(item));
  }
  // 調べているあいだに消えたページや、ほかの所で編集モードになったページは除く。同じ大きさで続くページは、1つの文書にまとめる
  const chains: Found[][] = [];
  S.pages.forEach((item, i) => {
    const r = done.get(item.key), chain = chains.at(-1), prev = chain?.at(-1);
    if (!r || item.flowOf) return;
    if (chain && prev?.i === i - 1 && Math.abs(prev.r.W - r.W) < 1 && Math.abs(prev.r.H - r.H) < 1) chain.push({ item, i, r });
    else chains.push([{ item, i, r }]);
  });
  if (!chains.length) {
    setSaved('');
    return;
  }
  commit();
  let cur = curItem();
  for (const chain of chains) {
    const f = newFlow(chain);
    S.flows[f.id] = f;
    noteStart(f);
    // 書き込みは、同じ番目のページに残す
    const sheets = chain.map(({ item }, part) => ({ ...newSheetPage(f, part), anns: item.anns }));
    S.pages.splice(S.pages.indexOf(chain[0].item), chain.length, ...sheets);
    cur = sheets[chain.findIndex((x) => x.item === cur)] ?? cur;
    syncFlowPages(f);
  }
  stayAt(cur);
  joinFlows();
  S.selAnn = null;
  await renderAll();
  scrollToPage();
  scheduleSave();
  setSaved('');
  say('編集モードにしました。ダブルクリックで直す・左の ⋮⋮ をドラッグで並べ替え');
}

// 続いているページから、1つの文書を作る
function newFlow(chain: Found[]): Flow {
  const { W, H } = chain[0].r;
  const full = chain.map((x) => x.r).filter((r) => r.bands.length);
  const margin = (xs: number[]) => clamp(xs.length ? Math.min(...xs) : 56, 18, H * 0.3);
  const t = margin(full.map((r) => r.bands[0].top));
  // 下が空いているだけのページ（短い文書や最後のページ）で、下の余白が大きくなりすぎないようにする
  const b = Math.min(margin(full.map((r) => H - Math.max(...r.bands.map((x) => x.bottom)))), Math.max(t, 40));
  const f: Flow = {
    id: newId('f'), W, H, m: { t, b }, left: full.length ? Math.min(...full.map((r) => r.left)) : 56, right: full.length ? Math.max(...full.map((r) => r.right)) : W - 56,
    paged: true, blocks: [], marks: [], versions: [], curVer: 0, src: chain.map((x) => structuredClone(x.item)),
  };
  // 段落どうしのふつうの間隔
  const gaps = full.flatMap((r) => r.bands.slice(1).map((x, i) => x.top - r.bands[i].bottom)).filter((v) => v >= 0 && v < H / 4);
  const gap = gaps.length ? median(gaps) : 6;
  chain.forEach(({ r }, part) => {
    // ページの頭のブロックは、元のページの頭の余白（lead）を持つ。gap は、前のページからあふれた文字の後ろに続いたときの間隔
    r.bands.forEach((x, i) => f.blocks.push(Object.assign(x.b, {
      lead: i ? 0 : Math.max(0, x.top - t), gap: i ? Math.max(0, x.top - r.bands[i - 1].bottom) : gap, breakBefore: !i && part > 0,
    })));
    // 白紙のページも、そのまま残す
    if (!r.bands.length) f.blocks.push({ ...newHolder(f), breakBefore: part > 0 });
  });
  // 画面の書体で少し長くなって、元のページに収まらないときは、下の余白を少し詰める
  const fits = () => {
    const parts = flowLayout(f, { plain: true });
    return parts.length === chain.length && parts.every((p, i) => !i || (starts(p[0]) && p[0].b.breakBefore));
  };
  while (!fits() && f.m.b > 4) f.m.b--;
  return f;
}

// 編集モードで、まだのページを全部ブロックに分ける
let converting = false;
export async function convert() {
  if (converting || getUi().convertError !== null) return;
  converting = true;
  const rest = () => S.pages.filter((p) => !p.flowOf);
  try {
    // 分けているあいだに、ページが増えることもある
    while (S.tool === 'block' && rest().length) await convertToFlow(rest());
  } catch (err) {
    console.error(err);
    setUi({ convertError: messageOf(err) });
    setSaved('');
  } finally {
    converting = false;
  }
}
