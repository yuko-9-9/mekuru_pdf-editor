import { setUi } from '../ui';
import type { Page } from './model';
import { S } from './state';
import { store } from './store';

// 自動保存。閉じても、次に開いたときに続きから始められるようにする（読み戻すのは files.ts の restore）

// 自動保存や書き出しの様子を、上のバーに出す
export const setSaved = (saved: string) => setUi({ saved });

export const snapshotPages = () => S.pages.map((p): Page => ({ ...p, anns: structuredClone(p.anns) }));
const session = () => ({
  uid: S.uid,
  docs: S.docs.map((d) => ({ id: d.id, name: d.name })),
  pages: snapshotPages(),
  flows: S.flows,
  assets: S.assets,
  cur: S.cur,
  zoom: S.zoom,
  selected: [...S.selected],
  pageNo: S.pageNo,
});
export type Session = ReturnType<typeof session>;

let timer = 0;
export function scheduleSave() {
  window.clearTimeout(timer);
  setSaved('…');
  timer = window.setTimeout(saveNow, 400);
}
async function saveNow() {
  if (!S.pages.length) return;
  try {
    await store.set('session', session());
    setSaved('自動保存済み');
  } catch (err) {
    console.error(err);
    setSaved('自動保存できませんでした');
  }
}
window.addEventListener('beforeunload', () => {
  if (timer) void saveNow();
});
