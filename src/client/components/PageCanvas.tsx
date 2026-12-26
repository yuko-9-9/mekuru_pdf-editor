import { AnnOverlay } from './AnnOverlay';
import { MarkPop } from './MarkPop';
import { PageNumbers } from './PageNumbers';
import { TextEditor } from './TextEditor';

// ページを描く所。絵・書き込み・編集モードの層を重ねる（ページの絵と編集モードの層は、まだ editor.mjs が描く）
export function PageCanvas() {
  return (
    <div id="pageWrap">
      <canvas id="pdfCanvas"></canvas>
      <div id="flowStack" hidden></div>
      <AnnOverlay />
      <TextEditor />
      <div id="flowLayer" hidden></div>
      <textarea id="flowEditor" className="flow-editor" rows={1} spellCheck={false} hidden aria-label="段落を直す"></textarea>
      <PageNumbers />
      <MarkPop />
    </div>
  );
}
