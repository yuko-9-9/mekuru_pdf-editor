import type { Tool } from './tools';

// React の部品から editor.mjs を動かす窓口。中身は、editor.mjs が読み込まれたときに入る
type Editor = {
  // 開く・保存
  home(): void;
  open(): void;
  openFile(file: File): void;
  merge(): void;
  mergeFile(file: File): void;
  save(): void;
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
  search(text: string): void;
  // 書き込みと編集
  undo(): void;
  redo(): void;
  setTool(tool: Tool): void;
  setProp(prop: 'color', value: string): void;
  setProp(prop: 'width' | 'size', value: number): void;
  deleteSelected(): void;
  startEdit(): void;
  revertEdit(): void;
  toggleAi(): void;
  pickImage(): void;
  imageFile(file: File): void;
  sign(): void;
  stamp(text: string, dated: boolean): void;
  replaceText(): void;
  countText(): void;
  clearAnns(): void;
  saveAnns(): void;
  loadAnns(): void;
  annsFile(file: File): void;
};
export const editor: Partial<Editor> = {};
