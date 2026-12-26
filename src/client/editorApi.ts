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
  extract(): void; // チェックしたページを別のPDFにする
  clearChecked(): void;
  // ページと表示
  goPage(index: number): void; // 0から
  goPageKey(key: string): void;
  zoomIn(): void;
  zoomOut(): void;
  fitWidth(): void;
  fitPage(): void;
  rotate(): void;
  addBlankPage(): void;
  duplicatePage(): void;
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
