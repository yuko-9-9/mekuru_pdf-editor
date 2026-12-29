import type { Ann } from './annotations';
import type { Font } from './fonts';
import type { ListKind } from './lists';

// 編集モードの画面に出すもの。editor/flow/view.ts がブロックの並びから作って、components/ の部品が描く。
// 場所と大きさは px で、縦につないだページの左上から測る
export type Place = { left: number; top: number; width: number; height: number };

// 縦につないだページのあいだ（px）
export const PAGE_GAP = 16;

export const LEVELS = { h1: '大見出し', h2: '中見出し', h3: '小見出し', p: '本文' };
export type Level = keyof typeof LEVELS;
export type Align = 'left' | 'center' | 'right';

// 1つのブロック。ページをまたぐブロックは、ページごとに分かれる
export type BlockView = Place & {
  id: string;
  part: number; // 何ページ目か（0から）
  type: 'text' | 'img' | 'band'; // band は、表や見出しの帯のように、絵の上に文字が載っているもの
  first: boolean; // ブロックの始まりか（前のページからの続きではないか）
  hard: boolean; // ここから改ページ
  selected: boolean;
  multi: boolean; // ほかのブロックとまとめて選んでいる
  editing: boolean; // 文字を直しているところ
  // 帯の中の、直せる文字と、まだ文字のないマス。場所はブロックの左上から
  texts: (Place & { id: string; selected: boolean })[];
  cells: (Place & { row: number; col: number; selected: boolean })[];
};

// 文字の書式の、変えるところ
export type TextStyle = {
  level?: Level; bold?: boolean; underline?: boolean; font?: Font; list?: ListKind; align?: Align; lh?: number; indent?: number; size?: number; color?: string;
};

// 選んでいる文字の書式
export type TextFormat = {
  id: string;
  level: Level;
  bold: boolean;
  underline: boolean;
  font: Font;
  list: ListKind | null;
  align: Align;
  lh: number; // 行の高さ。文字の大きさの何倍か
  size: number; // 文字の大きさ（pt）
  indent: number; // 左の余白（pt）と、変えられる範囲
  indentMin: number;
  indentMax: number;
};

// 選んでいるブロックに出す、ボタンの列
export type ToolsView = {
  id: string; // 出すブロック。まとめて選んでいるときは、最初のブロック
  type: BlockView['type'];
  count: number; // 選んでいるブロックの数
  text: TextFormat | null; // 選んでいる文字
  heading: boolean;
  cell: { row: number; col: number } | null; // 表の、選んでいるマス
  hard: boolean;
  gap: number; // 上の間隔（pt）
  below: boolean; // 上に出す場所がないので、ブロックの下に出す
};

// 添削で変わった所の印
export type MarkView = Place & { id: string };

// 段落を足すボタン。after の後ろに足す
export type AddView = { after: string | null; empty: boolean; left: number; top: number };

export type FlowPage = {
  part: number;
  top: number; // ページの上の端
  blocks: BlockView[];
  adds: AddView[];
  anns: Ann[]; // 書き込みと、重ねた画像
  marks: MarkView[];
};

// width と height は、1ページの大きさ
export type FlowView = { width: number; height: number; zoom: number; pages: FlowPage[]; tools: ToolsView | null };

// 直している段落の入力欄。画面の段落に、ぴったり重ねる。size は px
export type EditingView = Place & { id: string; text: string; size: number; lh: number; font: Font; bold: boolean; color: string; align: Align };

// つかんだブロックを入れる場所。となりのブロックの前か後ろ
export type DropAt = { page: number; before?: string; after?: string };
