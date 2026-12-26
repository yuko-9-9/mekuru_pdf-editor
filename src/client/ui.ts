import { useSyncExternalStore } from 'react';
import type { Tool } from './tools';

// 左の一覧に出すページ
export type PageInfo = {
  id: string;
  anns: number; // 書き込みの数
  checked: boolean;
  flow: boolean; // 編集モードのブロックに分けてあるか
  look: string; // 中身の版。変わったら、小さい絵を描き直す
};

// 添削の変更点と、版
export type Mark = { id: string; before: string; after: string; reason: string; color: string; version: string };
export type Version = { name: string; summary?: string; time: number; color: string };

// 画面の状態。React の部品と editor.mjs の両方から読み書きできるように、React の外に置く
export type Ui = {
  // 開いているダイアログ
  guide: boolean; // 使い方ガイド
  guideStep: number;
  help: boolean; // ショートカット一覧
  leave: boolean; // 最初の画面に戻る前の確認
  done: number | null; // 編集モードを終わる前の確認。直した文字の数
  overwrite: string | null; // 上書きの確認。ファイルの名前
  replace: boolean; // 文字の置き換え
  find: string; // 置き換えで探す文字
  sign: boolean; // 署名

  ai: boolean; // AI添削のパネルを開いているか
  markPop: { id: string; left: number; top: number } | null; // 開いている変更点の吹き出しと、ページの中での場所
  hint: boolean; // はじめて使うときのヒント
  notice: string; // 下に少しのあいだ出るお知らせ
  showNotice: boolean;
  searchText: string; // 検索欄の文字

  // ここから下は、editor.mjs が変わるたびに書き込む
  doc: string; // 開いているPDFの名前とページ数
  saved: string; // 自動保存や書き出しの様子
  file: string | null; // 「保存」で上書きするファイルの名前
  pages: PageInfo[];
  page: number; // いま見ているページ（1から）
  dropPage: string | null; // 編集モードで動かしているブロックの下にある、左の一覧のページ
  zoom: number;
  pageNo: boolean; // ページ番号を入れるか
  canUndo: boolean;
  canRedo: boolean;
  searchInfo: string;
  hits: { id: string; page: number; count: number }[]; // 検索で見つかったページ
  review: { versions: Version[]; current: number; marks: Mark[] } | null; // いま見ているページの添削。編集モードにする前は null
  tool: Tool;
  // 選んでいるもの（なければ、次に書くもの）の種類と見た目
  target: string;
  color: string;
  width: number;
  size: number;
  canDelete: boolean;
};

let ui: Ui = {
  guide: false, guideStep: 0, help: false, leave: false, done: null, overwrite: null, replace: false, find: '', sign: false,
  ai: false, markPop: null,
  hint: false, notice: '', showNotice: false, searchText: '',
  doc: '', saved: '', file: null, pages: [], page: 1, dropPage: null, zoom: 1, pageNo: false,
  canUndo: false, canRedo: false, searchInfo: '', hits: [], review: null,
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

const HINT_CLOSED = 'mekuru.hintClosed';
export const showHint = () => setUi({ hint: !localStorage.getItem(HINT_CLOSED) });
export function closeHint() {
  localStorage.setItem(HINT_CLOSED, '1');
  setUi({ hint: false });
}

let noticeTimer = 0;
export function say(notice: string) {
  window.clearTimeout(noticeTimer);
  setUi({ notice, showNotice: !!notice });
  if (notice) noticeTimer = window.setTimeout(() => setUi({ showNotice: false }), 4000);
}

// 上書きしてよいか聞いて、答えを待つ
type Answer = 'ok' | 'as' | null; // 上書き・別の名前で保存・やめる
let answer: (a: Answer) => void;
export function askOverwrite(name: string) {
  setUi({ overwrite: name });
  return new Promise<Answer>((resolve) => {
    answer = resolve;
  });
}
export function answerOverwrite(a: Answer) {
  setUi({ overwrite: null });
  answer(a);
}
