import * as pdfjs from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { editor, type Editor } from '../editorApi';
import { guideSeen, openGuide, say, setUi } from '../ui';
import { addAnn, changeAnn, clearAnns, deleteSelectedAnn, endTyping, loadAnns, retext, saveAnns, selectAnn, typeIn, typeNew } from './anns';
import { syncUi } from './bars';
import { dropFiles, goHome, leave, mergeFile, openFile, openSample, pickOpen, restore } from './files';
import { addBlockAfter, copyBlock, deleteBlock, duplicateBlock, resizeImage } from './flow/blocks';
import { convert } from './flow/convert';
import { blockToFloat, duplicateFloat, floatToBlock, placeFloat, removeFloat, selectFloat } from './flow/floats';
import { flowLayout } from './flow/layout';
import { dropBlock, dropSpot, moveBlockBy, moveToPage, sendToPage } from './flow/move';
import { clearSelection, selectBlock, selectCell, selectSection, selectTo } from './flow/select';
import { setGap, setTextStyle, toggleHardBreak } from './flow/style';
import { tableOp, typeInCell } from './flow/table';
import { changeText, editText, endText } from './flow/text';
import { imageFile, insertImage, stamp } from './images';
import './keys';
import { endEdit, finishEdit, revertEdit, setProp, setTool } from './mode';
import { addBlankPage, checkPage, clearChecked, deletePage, duplicatePage, goPage, movePage, rotatePage } from './pages';
import { textLines } from './pdfText';
import { acceptAllMarks, acceptMark, aiBlocks, applyAi, rejectMark, restoreVersion, showMark, toggleAi } from './review';
import { extract, print, savePdf } from './save';
import { render, renderAll, thumb, togglePageNo } from './screen';
import { curFlow, curItem, S } from './state';
import { redo, undo } from './undo';
import { $ } from './util';
import { countText, countWord, openReplace, replaceWord, search } from './words';
import { fitPage, fitWidth, followScroll, setCurPart, setZoom, zoomIn, zoomOut } from './zoom';

// ここから始まる。React の部品から呼ばれる操作（editorApi.ts）に中身を入れて、前回の続きを開く

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;

const needDoc = (fn: () => unknown) => () => void (S.pages.length ? fn() : say('先にPDFを開いてください'));
const commands: Editor = {
  home: goHome, leave, open: pickOpen, openFile, openSample, dropFiles,
  merge: needDoc(() => $('mergeInput').click()), mergeFile,
  save: () => savePdf(), saveAs: needDoc(() => savePdf('as')), download: needDoc(() => savePdf('download')), print: needDoc(print), extract: needDoc(extract),

  goPage, goPageId: (id) => goPage(S.pages.findIndex((p) => p.key === id)), thumb,
  movePage, rotatePage, duplicatePage, deletePage, checkPage, clearChecked, addBlankPage: needDoc(addBlankPage),
  zoomIn, zoomOut, fitWidth, fitPage, togglePageNo: needDoc(togglePageNo),
  search, countWord, replaceWord, replaceText: needDoc(openReplace), countText: needDoc(countText),

  undo, redo, setTool, setProp,
  selectAnn, addAnn, changeAnn, typeNew, typeIn, endTyping, textLines: () => textLines(curItem()), retext,
  deleteSelected: () => (S.tool === 'block' && S.selBlock ? deleteBlock(S.selBlock) : deleteSelectedAnn()),
  clearAnns, saveAnns: needDoc(saveAnns), loadAnns: needDoc(() => $('annInput').click()), annsFile: loadAnns,
  pickImage: needDoc(() => $('imgInput').click()), imageFile, insertImage, sign: needDoc(() => setUi({ sign: true })),
  stamp: (text, dated) => needDoc(() => stamp(text, dated))(),

  startEdit: needDoc(() => setTool('block')), finishEdit, endEdit, revertEdit, convert,
  lookAt(part) {
    const f = curFlow();
    if (f) setCurPart(f, part);
  },
  followScroll, selectBlock, selectTo, selectSection, selectCell, clearSelection,
  editText: (id) => editText(id), typeInCell, changeText, endText: () => endText(), setTextStyle,
  addBlockAfter, moveBlockBy, moveToPage, sendToPage, dropSpot, dropBlock, duplicateBlock, copyBlock, deleteBlock,
  setGap, toggleHardBreak, tableOp, resizeImage,
  selectFloat, placeFloat, duplicateFloat, removeFloat, floatToBlock, blockToFloat,
  toggleAi, aiBlocks, applyAi, restoreVersion, showMark, rejectMark, acceptMark, acceptAllMarks,
};
Object.assign(editor, commands);

// トラックパッドのピンチ（ctrl+ホイール）で拡大と縮小
let wheelTimer = 0, wheelZoom = 0;
document.querySelector<HTMLElement>('.stage')!.addEventListener('wheel', (e) => {
  if (!e.ctrlKey || !S.pages.length) return;
  e.preventDefault();
  window.clearTimeout(wheelTimer);
  wheelZoom = (wheelZoom || S.zoom) * Math.exp(-e.deltaY * 0.01);
  wheelTimer = window.setTimeout(() => {
    void setZoom(wheelZoom);
    wheelZoom = 0;
  }, 60);
}, { passive: false });

// ページの外（灰色の所）を押したら、ブロックの選択を外す
document.querySelector('.canvas-area')!.addEventListener('pointerdown', (e) => {
  const target = e.target as Element;
  if (S.tool === 'block' && target.isConnected && !target.closest('#pageWrap, #searchResults, .viewbar, .hint')) clearSelection();
});

syncUi();
restore().then((ok) => {
  if (!ok && !guideSeen()) openGuide(0); // はじめて来た人には、使い方ガイドを見せる
  return ok ? renderAll() : render();
}).catch((err) => {
  console.error(err);
  void render();
});

// 動きを確かめるとき（?debug）だけ、中身を見られるようにする
if (location.search.includes('debug')) Object.assign(window, { __mekuru: { S, flowLayout } });
