import { useSyncExternalStore } from 'react';
import type { Tool } from './tools';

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
  page: number; // いま見ているページ（1から）
  pages: number;
  checked: number; // 左の一覧でチェックしたページの数
  zoom: number;
  inFlow: boolean; // いま見ているページを、編集モードのブロックに分けてあるか
  pageNo: boolean; // ページ番号を入れるか
  canUndo: boolean;
  canRedo: boolean;
  searchInfo: string;
  hits: { key: string; page: number; count: number }[]; // 検索で見つかったページ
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
  doc: '', saved: '', file: null, page: 1, pages: 0, checked: 0, zoom: 1, inFlow: false, pageNo: false,
  canUndo: false, canRedo: false, searchInfo: '', hits: [],
  tool: 'select', target: 'select', color: '#e5484d', width: 3, size: 16, canDelete: false,
};
const listeners = new Set<() => void>();

export const getUi = () => ui;
export function setUi(next: Partial<Ui>) {
  // editor.mjs は描き直すたびに呼ぶので、変わっていなければ何もしない
  if ((Object.keys(next) as (keyof Ui)[]).every((k) => ui[k] === next[k])) return;
  ui = { ...ui, ...next };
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
