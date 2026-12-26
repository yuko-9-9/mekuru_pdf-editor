import type { Mode, Paragraph } from '../prompt';
import type { Reply } from './ai';
import type { Ann, Point, TextAnn, TextLine } from './annotations';
import type { Tool } from './tools';

// React の部品から editor.mjs を動かす窓口。中身は、editor.mjs が読み込まれたときに入る
type Editor = {
  // 開く・保存
  home(): void;
  leave(): void; // 保存せずに閉じて、最初の画面へ
  open(): void;
  openFile(file: File): void;
  openSample(file: string, name: string): void;
  dropFiles(data: DataTransfer): void;
  merge(): void;
  mergeFile(file: File): void;
  save(): Promise<boolean>; // 保存できたか
  saveAs(): void;
  download(): void;
  print(): void;
  // ページの一覧（index は0から）
  goPage(index: number): void;
  goPageId(id: string): void;
  thumb(id: string): Promise<HTMLCanvasElement>; // ページの小さい絵を描く
  movePage(from: number, to: number): void;
  rotatePage(index: number): void;
  duplicatePage(index: number): void;
  deletePage(index: number): void;
  checkPage(id: string, on: boolean): void;
  clearChecked(): void;
  extract(): void; // チェックしたページを別のPDFにする
  // 表示
  zoomIn(): void;
  zoomOut(): void;
  fitWidth(): void;
  fitPage(): void;
  addBlankPage(): void;
  togglePageNo(): void;
  search(): void; // 検索欄の文字で探す
  // 書き込みと編集
  undo(): void;
  redo(): void;
  setTool(tool: Tool): void;
  setProp(prop: 'color', value: string): void;
  setProp(prop: 'width' | 'size', value: number): void;
  selectAnn(id: string | null): void;
  addAnn(a: Ann): void;
  changeAnn(a: Ann, first: boolean): void; // 動かしている途中。first は動かし始めたとき（ここまで元に戻せる）
  typeNew(type: TextAnn['type'], at: Point): void; // その場所に文字を入れる
  typeIn(id: string): void; // 書き込みの文字を直す
  endTyping(): void;
  textLines(): Promise<TextLine[]>; // いま見ているページにもともとある文字
  retext(at: Point): void; // もともとある文字を書き換える
  deleteSelected(): void;
  startEdit(): void;
  finishEdit(): void; // 「終わる」。直した所があれば、保存するか確かめる
  endEdit(message: string): void;
  revertEdit(): void;
  // AI添削
  toggleAi(): void;
  aiBlocks(scope: 'page' | 'all'): Promise<Paragraph[] | null>; // 頼む段落。編集モードでなければ、先に変える
  applyAi(mode: Mode, ids: string[] | null, reply: Reply): void; // 返事を段落に入れて、新しい版にする。ids は頼んだ段落
  restoreVersion(index: number): void;
  showMark(id: string): void; // 変更点のある所まで動かして、吹き出しを開く
  rejectMark(id: string): void;
  acceptMark(id: string): void;
  acceptAllMarks(): void;
  // 画像・署名・はんこ
  pickImage(): void;
  imageFile(file: File): void;
  insertImage(src: string, w: number, h: number, widthPt: number): void;
  sign(): void;
  stamp(text: string, dated: boolean): void;
  // 文字
  replaceText(): void;
  countWord(word: string): number; // 置き換えられる所に、いくつあるか
  replaceWord(word: string, to: string): void;
  countText(): void;
  // 書き込みのファイル
  clearAnns(): void;
  saveAnns(): void;
  loadAnns(): void;
  annsFile(file: File): void;
};
export const editor: Partial<Editor> = {};
