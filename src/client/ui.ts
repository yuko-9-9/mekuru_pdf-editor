import { useSyncExternalStore } from 'react';
import type { Tool } from './tools';

// 左の一覧に出すページ
export type PageInfo = {
  id: string;
  anns: number; // 書き込みの数
  checked: boolean;
  look: string; // 中身の版。変わったら、小さい絵を描き直す
};

// 画面の状態。React の部品と editor.mjs の両方から読み書きできるように、React の外に置く
export type Ui = {
  // 使い方ガイドとショートカット一覧
  guide: boolean;
  guideStep: number;
  help: boolean;

  // ここから下は、editor.mjs が変わるたびに書き込む
  doc: string; // 開いているPDFの名前とページ数
  saved: string; // 自動保存や書き出しの様子
  file: string | null; // 「保存」で上書きするファイルの名前
  pages: PageInfo[];
  page: number; // いま見ているページ（1から）
  dropPage: string | null; // 編集モードで動かしているブロックの下にある、左の一覧のページ
  zoom: number;
  inFlow: boolean; // いま見ているページを、編集モードのブロックに分けてあるか
  pageNo: boolean; // ページ番号を入れるか
  canUndo: boolean;
  canRedo: boolean;
  searchInfo: string;
  hits: { id: string; page: number; count: number }[]; // 検索で見つかったページ
  tool: Tool;
  // 選んでいるもの（なければ、次に書くもの）の種類と見た目
  target: string;
  color: string;
  width: number;
  size: number;
  canDelete: boolean;
};

let ui: Ui = {
  guide: false, guideStep: 0, help: false,
  doc: '', saved: '', file: null, pages: [], page: 1, dropPage: null, zoom: 1, inFlow: false, pageNo: false,
  canUndo: false, canRedo: false, searchInfo: '', hits: [],
  tool: 'select', target: 'select', color: '#e5484d', width: 3, size: 16, canDelete: false,
};
const listeners = new Set<() => void>();

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

export const getUi = () => ui;
export function setUi(next: Partial<Ui>) {
  // editor.mjs は描き直すたびに呼ぶので、変わっていなければ何もしない
  const changed = (Object.keys(next) as (keyof Ui)[]).filter((k) => !same(ui[k], next[k]));
  if (!changed.length) return;
  ui = { ...ui, ...Object.fromEntries(changed.map((k) => [k, next[k]])) };
  listeners.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export const useUi = () => useSyncExternalStore(subscribe, getUi);

// 保存先のファイルを選べるブラウザーか（選べなければ、ダウンロードで渡す）
export const canPick = typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function' && window.isSecureContext;

const GUIDE_SEEN = 'mekuru.guideSeen';
export const guideSeen = () => !!localStorage.getItem(GUIDE_SEEN);
// 番号を渡さなければ、前に見ていたステップから開く
export function openGuide(step = ui.guideStep) {
  localStorage.setItem(GUIDE_SEEN, '1');
  setUi({ guide: true, guideStep: step });
}
export const showGuideStep = (guideStep: number) => setUi({ guideStep });
export const closeGuide = () => setUi({ guide: false });
export const openHelp = () => setUi({ help: true });
export const closeHelp = () => setUi({ help: false });
