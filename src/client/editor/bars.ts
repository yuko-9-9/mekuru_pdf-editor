import { setUi } from '../ui';
import { markColor } from './flow/marks';
import { selectedBlock, selectedText } from './flow/selection';
import { curItem, findAnn, flowOf, hist, S } from './state';

// AI添削のパネルに出す、いま見ているページの版と変更点
function reviewProps() {
  const f = flowOf(curItem());
  if (!f) return null;
  return {
    versions: f.versions.map((v, n) => ({ name: n ? `第${n}版・${v.label}` : '原文', summary: v.summary, time: v.time, color: (n && v.color) || '#9ca3af' })),
    current: f.curVer,
    marks: f.marks.map((m) => {
      const v = f.versions[m.ver];
      return { id: m.id, before: m.before, after: m.after, reason: m.reason, color: markColor(f, m), version: v ? `第${m.ver}版・${v.label}` : '添削' };
    }),
  };
}

// いま選んでいるもの（なければ、次に書くもの）の種類と見た目
function targetProps() {
  const { color, width, size } = S;
  if (S.tool === 'block') {
    const b = selectedBlock(), t = selectedText();
    return { target: !b ? 'block' : t ? 'text' : 'image', color: t?.color || color, width, size: t?.size || size, canDelete: !!b };
  }
  const a = findAnn(S.selAnn);
  if (!a) return { target: S.tool, color, width, size, canDelete: false };
  return { target: a.type, color: a.color || color, width: ('width' in a && a.width) || width, size: (a.type === 'text' && a.size) || size, canDelete: true };
}

// 上のバー・ツールバー・表示のバー・左の一覧に出すことを、画面の部品に渡す
export function syncUi() {
  const names = [...new Set(S.docs.map((d) => d.name))].join(' + ') || '新しい文書';
  setUi({
    doc: S.pages.length ? `${names}（${S.pages.length}ページ）` : '',
    file: S.file?.name ?? null,
    pages: S.pages.map((p) => ({
      id: p.key, anns: p.anns.length, checked: S.selected.has(p.key), flow: p.flowOf ?? null,
      look: p.flowOf ? `${p.flowOf}-${S.looks[p.flowOf] || 0}` : String(p.rot),
    })),
    page: S.cur + 1,
    zoom: S.zoom,
    pageNo: S.pageNo,
    canUndo: hist.undo.length > 0,
    canRedo: hist.redo.length > 0,
    review: reviewProps(),
    tool: S.tool,
    ...targetProps(),
  });
}

// 検索中なら止めて、結果を消す。ページの並びが変わったら、古い結果は使えない
export let searchRun = 0;
export function dropHits() {
  searchRun++;
  setUi({ searchInfo: '', hits: [] });
}
