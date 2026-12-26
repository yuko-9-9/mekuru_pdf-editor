import { editor } from '../editorApi';
import { openGuide } from '../ui';

// はじめの画面：紙のカードと、できることの一覧
export function EmptyState() {
  return (
    <div id="dropHint" className="empty-state">
      <div className="empty-sheet">
        <div className="empty-paper" aria-hidden="true"></div>
        <p className="empty-kicker">ブラウザだけで動く PDF エディター</p>
        <h1>PDFを開いて、<br />書き込んで、<br />そのまま保存。</h1>
        <p className="empty-lead">この紙の上にPDFをドロップするか、ファイルを選んでください。開いたPDFは、このパソコンの外へは送られません。</p>
        <div className="empty-actions">
          <button id="emptyOpenBtn" type="button" onClick={() => editor.open?.()} className="btn primary big"><svg><use href="#i-open"/></svg><span>PDFを選ぶ</span></button>
          <button id="emptyGuideBtn" type="button" onClick={() => openGuide(0)} className="btn big"><span>使い方を見る</span></button>
        </div>
        <div className="samples" aria-label="サンプルで試す">
          <span>または、サンプルで試す：</span>
          <button type="button" className="link-btn" data-sample onClick={() => editor.openSample?.('ohanashikai-kikakusho.pdf', 'サンプル_お話し会企画書.pdf')}>お話し会の企画書</button>
        </div>
      </div>
      <ol className="feature-list">
        <li><b>書き込む</b><span>文字・ペン・マーカー・図形、署名とはんこ</span></li>
        <li><b>直す</b><span>元の文字や段落をそのまま書き直し、赤ペンで添削</span></li>
        <li><b>まとめる</b><span>ページの並べ替え・回転・削除・結合</span></li>
      </ol>
    </div>
  );
}
