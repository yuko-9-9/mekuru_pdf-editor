import { useEffect } from 'react';
import { AiPanel } from './components/AiPanel';
import { DoneDialog } from './components/DoneDialog';
import { EmptyState } from './components/EmptyState';
import { GuideDialog } from './components/GuideDialog';
import { HelpDialog } from './components/HelpDialog';
import { Hint } from './components/Hint';
import { Icons } from './components/Icons';
import { LeaveDialog } from './components/LeaveDialog';
import { OverwriteDialog } from './components/OverwriteDialog';
import { PageCanvas } from './components/PageCanvas';
import { PagesPanel } from './components/PagesPanel';
import { ReplaceDialog } from './components/ReplaceDialog';
import { SearchResults } from './components/SearchResults';
import { SignDialog } from './components/SignDialog';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';
import { ViewBar } from './components/ViewBar';

// 画面の骨組み。
// 上のバー・ツールバー・表示のバー・左のページ一覧・検索結果・使い方ガイド・ショートカット一覧は React で動く。
// ほかの部品は、まだ editor.mjs が id で探して表示や動きをつけているので、状態を持たせて描き直さないこと
// （移し終えた部品から React に任せる）
export function App() {
  useEffect(() => {
    void import('./editor.mjs');
  }, []);

  return (
    <>
      <Icons />
      <TopBar />
      <div className="workspace">
        <PagesPanel />
        <main className="stage">
          <Toolbar />
          <Hint />
          <div className="canvas-area">
            <div className="flow-badge" role="status"><b>編集中</b><span>ダブルクリックで直す・⋮⋮ で並べ替え</span><button id="flowDoneBtn" type="button">終わる</button></div>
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
      <div className="drop-overlay" aria-hidden="true"><div><svg><use href="#i-open"/></svg><p>ドロップして開く（開いているときは末尾に結合）</p></div></div>
      <p id="notice" role="status" aria-live="polite" />
    </>
  );
}
