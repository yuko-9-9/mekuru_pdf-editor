import type { Mode, Paragraph } from '../../prompt';
import type { Reply } from '../ai';
import { getUi, openMarkPop, say, setUi } from '../ui';
import { pageLists, reorderBlocks, setPageLists } from './flow/contents';
import { convertToFlow } from './flow/convert';
import { findText, flowLayout, partOf, textUnits } from './flow/layout';
import { closeMarkPop, findMark, replaceRange, VERSION_COLORS } from './flow/marks';
import { endText } from './flow/text';
import { commit } from './history';
import { setTool } from './mode';
import type { Flow } from './model';
import { refreshFlow, render } from './screen';
import { curFlow, curItem, newId, S, sheetIndex } from './state';

// AI添削（Claude に頼むのは components/AiPanel）

export function toggleAi() {
  const { ai } = getUi();
  if (!ai && !S.pages.length) return say('先にPDFを開いてください');
  setUi({ ai: !ai });
  if (!ai) setTool('block');
}

// 添削を頼む段落。編集モードになっていなければ、先に変える
export async function aiBlocks(scope: 'page' | 'all'): Promise<Paragraph[] | null> {
  await endText();
  const page = curItem();
  if (page && !page.flowOf) await convertToFlow([page]);
  const f = curFlow(), item = curItem();
  if (!f || !item?.flowOf) return null;
  const here = new Set(flowLayout(f)[item.part]?.map((fr) => fr.b));
  const units = textUnits(f).filter(({ t, blk }) => t.text.trim() && (scope === 'all' || here.has(blk)));
  if (units.length) return units.map(({ t }) => ({ id: t.id, text: t.text }));
  say('添削できる文字のブロックがありません');
  return null;
}

const LABELS: Record<Mode, string> = { proofread: '誤字・表現の添削', structure: '構成の見直し', concise: '簡潔に', polite: 'ていねいに' };
// 版に残すもの：文字と、ページごとの並び
const contentsOf = (f: Flow) => ({
  texts: Object.fromEntries(textUnits(f).map(({ t }) => [t.id, t.text])),
  order: f.blocks.map((b) => b.id),
  pages: pageLists(f).map((p) => ({ lead: p.lead, ids: p.bs.map((b) => b.id) })),
});
// order にあるブロックだけを、その順に入れ替える。戻り値は、順番が変わったか
function sortBlocks(f: Flow, order: string[]) {
  const pos = new Map([...new Set(order)].map((id, i) => [id, i]));
  const sorted = f.blocks.filter((b) => pos.has(b.id)).sort((p, q) => pos.get(p.id)! - pos.get(q.id)!);
  const next = f.blocks.map((b) => (pos.has(b.id) ? sorted.shift()! : b));
  const moved = next.some((b, i) => b !== f.blocks[i]);
  reorderBlocks(f, next);
  return moved;
}

// Claude の返事を段落に入れて、新しい版にする。ids は頼んだ段落（頼む前に貼ったときは null）
export function applyAi(mode: Mode, ids: string[] | null, reply: Reply) {
  const f = ids ? Object.values(S.flows).find((x) => ids.some((id) => findText(x, id))) : curFlow();
  if (!f) throw new Error(ids ? '頼んだ段落が見つかりませんでした。もう一度頼んでください' : '先に「コピー」を押してから、返事を貼り付けてください');
  // 違う文書の返事を貼ったときに、関係ない所を直さないようにする
  const units = textUnits(f).filter((u) => !ids || ids.includes(u.t.id));
  commit();
  if (!f.versions.length) f.versions = [{ label: '原文', time: Date.now(), ...contentsOf(f), marks: [] }];
  const ver = f.versions.length;
  let n = 0;
  for (const { id, changes } of reply.edits ?? []) {
    const t = units.find((u) => u.t.id === id)?.t;
    let from = 0; // 同じ言葉が何度も出てくるときは、前に直した所の後ろから探す
    for (const change of (t && changes) ?? []) {
      const before = String(change.before ?? ''), after = String(change.after ?? '');
      if (!t || !before || before === after) continue;
      const next = t.text.indexOf(before, from), start = next < 0 ? t.text.indexOf(before) : next;
      if (start < 0) continue;
      replaceRange(f, t, start, start + before.length, after);
      from = start + after.length;
      f.marks.push({ id: newId('m'), bid: t.id, start, end: from, before, after, reason: String(change.reason || ''), ver });
      n++;
    }
  }
  // 並べ替えは、頼んだ範囲のブロックの中だけで行う（帯の中の文字は、帯ごと動かす）。順番に入っていないものは後ろへ
  const order = mode === 'structure' ? reply.order ?? [] : [];
  const moved = order.length > 0 && sortBlocks(f, [...order.flatMap((id) => units.find((u) => u.t.id === id) ?? []), ...units].map((u) => u.blk.id));
  f.versions.push({
    label: LABELS[mode], time: Date.now(), color: VERSION_COLORS[(ver - 1) % VERSION_COLORS.length],
    summary: [reply.summary, moved && '段落の順番を入れ替えました。'].filter(Boolean).join(' '),
    ...contentsOf(f), marks: structuredClone(f.marks),
  });
  f.curVer = ver;
  void refreshFlow(f);
  say(n || moved ? `第${ver}版：${n}か所を直しました${moved ? '（段落の順番も変更）' : ''}。色のついた所を押すと、変更前と理由が見られます` : '直すところは見つかりませんでした');
}

export async function restoreVersion(n: number) {
  await endText();
  const f = curFlow(), v = f?.versions[n];
  if (!f || !v || n === f.curVer) return;
  commit();
  for (const { t } of textUnits(f)) t.text = v.texts[t.id] ?? t.text;
  const byId = new Map(f.blocks.map((b) => [b.id, b]));
  if (v.pages && v.order.length === byId.size && v.order.every((id) => byId.has(id))) {
    setPageLists(f, v.pages.map((p) => ({ lead: p.lead, bs: p.ids.map((id) => byId.get(id)!) })));
  } else {
    // その版のあとにブロックを足したり消したりしたとき（と、前の版で作った文書）は、順番だけを戻す
    sortBlocks(f, v.order);
  }
  f.marks = structuredClone(v.marks);
  f.curVer = n;
  closeMarkPop();
  await refreshFlow(f);
  say(n ? `第${n}版に切り替えました` : '原文に戻しました（版の履歴は残っています）');
}

// 変更点のある所まで動かして、吹き出しを開く
export async function showMark(id: string) {
  const hit = findMark(id), u = hit && findText(hit.f, hit.m.bid);
  if (!u) return;
  const i = sheetIndex(hit.f, partOf(flowLayout(hit.f), u.blk));
  if (i >= 0 && i !== S.cur) {
    S.cur = i;
    await render();
  }
  const mark = getUi().flow?.pages.flatMap((p) => p.marks).find((m) => m.id === id);
  if (!mark) return;
  setUi({ reveal: id });
  window.setTimeout(() => openMarkPop(mark), 250);
}
// 変更を元に戻す（reject）か、そのままにして、印を外す
async function closeMark(id: string, reject: boolean) {
  const hit = findMark(id);
  if (!hit) return;
  const { f, m } = hit, t = findText(f, m.bid)?.t;
  commit();
  f.marks = f.marks.filter((x) => x !== m);
  if (reject && t) replaceRange(f, t, m.start, m.end, m.before);
  closeMarkPop();
  await refreshFlow(f);
}
export const rejectMark = (id: string) => closeMark(id, true);
export const acceptMark = (id: string) => closeMark(id, false);
export async function acceptAllMarks() {
  const f = curFlow();
  if (!f?.marks.length) return;
  commit();
  f.marks = [];
  closeMarkPop();
  await refreshFlow(f);
}
