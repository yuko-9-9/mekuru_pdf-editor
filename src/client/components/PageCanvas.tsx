import { useUi } from '../ui';
import { AnnOverlay } from './AnnOverlay';
import { FlowLayer } from './FlowLayer';
import { MarkPop } from './MarkPop';
import { PageNumbers } from './PageNumbers';
import { PageStack } from './PageStack';
import { ParagraphEditor } from './ParagraphEditor';
import { TextEditor } from './TextEditor';

// ページを描く所。ページの絵に、書き込みと編集モードの層を重ねる（#pdfCanvas の大きさと中身は、editor/screen.ts が描く）
export function PageCanvas() {
  const { sheets } = useUi();
  return (
    <div id="pageWrap">
      <canvas id="pdfCanvas" style={{ display: sheets.length ? 'none' : undefined }}></canvas>
      <PageStack />
      <AnnOverlay />
      <TextEditor />
      <FlowLayer />
      <ParagraphEditor />
      <PageNumbers />
      <MarkPop />
    </div>
  );
}
