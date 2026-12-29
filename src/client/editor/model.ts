import type { PDFDocument } from 'pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Ann } from '../annotations';
import type { Align, Level } from '../flow';
import type { Font } from '../fonts';

// 開いているものの形。ブラウザーに自動保存するので、前に保存したものも読めるように変えること（files.ts の restore）

export type Doc = { id: string; name: string; bytes: Uint8Array<ArrayBuffer>; pdf: PDFDocumentProxy; lib: PDFDocument };

// ページは3種類。PDFのページ、白紙、編集モードのページ（文書 flowOf の part 枚目）。
// key は並べ替えても変わらない名前で、rot は元の向きに足す回転
type PageBase = { key: string; rot: number; anns: Ann[] };
export type Size = { w: number; h: number };
export type SourcePage = PageBase & { docId: string; num: number; blank?: undefined; flowOf?: undefined };
type BlankPage = PageBase & { blank: Size; docId?: undefined; flowOf?: undefined };
export type FlowSheet = PageBase & { flowOf: string; part: number; blank: Size; docId?: undefined };
export type Page = SourcePage | BlankPage | FlowSheet;

// 編集モードでは、ページを「ブロック」（段落の文字、表や見出しの帯、画像）の並びに置き換える。
// ブロックはページごとに上から順に並べ、入りきらない分だけを次のページに送る。位置と大きさはすべて pt

// 文字のまとまり。ふつうの段落と、帯の中の1つずつの文字
export type Text = {
  id: string;
  text: string;
  size: number;
  font: Font;
  bold: boolean;
  color: string;
  lh: number; // 行の高さ。文字の大きさの何倍か
  align: Align;
  x: number;
  w: number;
  underline?: boolean;
  level?: Level; // 見出しの強さ。自分で選んだときだけ
  orig?: string; // 変換したときの文字
  restyled?: boolean; // 書式を変えたか
  indent?: number; // 左の余白をずらした量と、ずらす前の位置と幅
  x0?: number;
  w0?: number;
  n0?: number; // 変換したときの行の数と、書式を変える前の高さ
  h0?: number;
};
// 帯の中の文字。y0 は帯の上の端からの高さ、boxes は元の絵の中で文字のある所、cut は文字が増えたときに下地を伸ばす高さ
export type BandText = Text & { y0: number; n0: number; boxes: { x: number; y: number; w: number; h: number }[]; cut?: number };

type BlockBase = {
  id: string;
  x: number;
  w: number;
  gap: number; // 上の間隔
  lead?: number; // ページのいちばん上のブロックの、頭の余白
  breakBefore?: boolean; // ここからページの中身が変わる
  hardBreak?: boolean; // 自分で入れた改ページ
  pg?: number; // 前の版の、何ページ目の頭か
};
// holder は、白紙のページを残しておくための空の段落
export type TextBlock = BlockBase & Text & { type: 'text'; holder?: boolean };
// 帯は、元のPDFを横に切った1枚の絵（src）と、その上の直せる文字。bg は文字を抜いた下地、plain はふつうの段落
export type BandBlock = BlockBase & { type: 'band'; h: number; texts: BandText[]; src: string; bg: string; plain?: boolean };
export type ImageBlock = BlockBase & { type: 'img'; h: number; src: string };
export type Block = TextBlock | BandBlock | ImageBlock;

// 添削で変わった所。bid は文字の id、start と end は直したあとの文字の中での範囲、ver は何版目で変わったか
export type Mark = { id: string; bid: string; start: number; end: number; before: string; after: string; reason: string; ver: number };
// 添削の版。文字と、ページごとの並びを残しておく
export type Version = {
  label: string;
  summary?: string;
  time: number;
  color?: string;
  texts: Record<string, string>;
  order: string[];
  pages?: { lead: number; ids: string[] }[];
  marks: Mark[];
};

// 編集モードの文書。同じ大きさで続くページは、1つの文書にまとめる
export type Flow = {
  id: string;
  W: number;
  H: number;
  m: { t: number; b: number }; // 上と下の余白
  left: number; // 本文の左と右の端
  right: number;
  paged: true; // ブロックがページごとの中身に分かれているか（前の版で保存したものは、まだ分かれていない）
  blocks: Block[];
  marks: Mark[];
  versions: Version[];
  curVer: number;
  src: Page[]; // 元のページ
};

// ブロックをページに流し込んだときの、1ページの中の1つ。ページをまたぐブロックは分かれる
export type Line = { s: string; start: number; ind?: number }; // start は段落の中での位置、ind は字下げ
type TextFrag = { b: TextBlock | BandBlock; t: Text; y: number; h: number; lines: Line[]; from: number; to: number };
export type BoxFrag = { b: BandBlock | ImageBlock; y: number; h: number; lines?: undefined; c0?: number; c1?: number }; // 分かれた表は、c0 から c1 まで
export type Frag = TextFrag | BoxFrag;
export type Sheet = Frag[] & { tight: number }; // tight は、間隔を詰めた具合

// 元に戻すときのために残すもの
export type Snapshot = { pages: Page[]; flows: Record<string, Flow>; cur: number; selected: string[] };
