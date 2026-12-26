import { useEffect, type ReactNode } from 'react';
import { AiPanel } from './components/AiPanel';
import { DoneDialog } from './components/DoneDialog';
import { DropOverlay } from './components/DropOverlay';
import { EmptyState } from './components/EmptyState';
import { GuideDialog } from './components/GuideDialog';
import { HelpDialog } from './components/HelpDialog';
import { Hint } from './components/Hint';
import { Icons } from './components/Icons';
import { LeaveDialog } from './components/LeaveDialog';
import { Notice } from './components/Notice';
import { OverwriteDialog } from './components/OverwriteDialog';
import { PageCanvas } from './components/PageCanvas';
import { PagesPanel } from './components/PagesPanel';
import { ReplaceDialog } from './components/ReplaceDialog';
import { SearchResults } from './components/SearchResults';
import { SignDialog } from './components/SignDialog';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';
import { ViewBar } from './components/ViewBar';
import { editor } from './editorApi';
import { useUi } from './ui';

// いちばん外の枠。PDFを開いているか・編集モードかで、見た目を切り替える
function Frame({ children }: { children: ReactNode }) {
  const { pages, tool, ai } = useUi();
  return <div className={`app ${!pages.length ? 'empty' : tool === 'block' ? 'flow-on' : ''} ${ai ? 'ai-open' : ''}`}>{children}</div>;
}

// 画面の骨組み。
// ページの絵と編集モード（PageCanvas の中）は、まだ editor.mjs が id で探して中身を描いているので、
// PageCanvas に状態を持たせて描き直さないこと
export function App() {
  useEffect(() => {
    void import('./editor.mjs');
  }, []);

  return (
    <Frame>
      <Icons />
      <TopBar />
      <div className="workspace">
        <PagesPanel />
        <main className="stage">
          <Toolbar />
          <Hint />
          <div className="canvas-area">
            <div className="flow-badge" role="status"><b>編集中</b><span>ダブルクリックで直す・⋮⋮ で並べ替え</span><button id="flowDoneBtn" type="button" onClick={() => editor.finishEdit?.()}>終わる</button></div>
            <EmptyState />
            <PageCanvas />
            <SearchResults />
          </div>
          <ViewBar />
        </main>
      </div>
      <AiPanel />
      <LeaveDialog />
      <DoneDialog />
      <OverwriteDialog />
      <ReplaceDialog />
      <SignDialog />
      <GuideDialog />
      <HelpDialog />
      <DropOverlay />
      <Notice />
    </Frame>
  );
}
