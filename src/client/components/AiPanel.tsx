// AI添削のパネル
export function AiPanel() {
  return (
    <aside id="aiPanel" className="ai-panel" aria-label="AIで添削" hidden>
      <div className="ai-head">
        <svg><use href="#i-sparkle"/></svg>
        <h2>AIで添削</h2>
        <button id="aiClose" type="button" className="icon-btn small" aria-label="閉じる" title="閉じる"><svg><use href="#i-close"/></svg></button>
      </div>
      <div className="ai-body">
        <div className="ai-modes" role="radiogroup" aria-label="何をするか">
          <label><input type="radio" name="aiMode" value="proofread" defaultChecked /><span><b>誤字・表現を直す</b><small>意味は変えずに最小限</small></span></label>
          <label><input type="radio" name="aiMode" value="structure" /><span><b>構成を見直す</b><small>段落の順番やつなぎを整える</small></span></label>
          <label><input type="radio" name="aiMode" value="concise" /><span><b>簡潔にする</b><small>回りくどい所を短く</small></span></label>
          <label><input type="radio" name="aiMode" value="polite" /><span><b>ていねいにする</b><small>社外向けの言い回しに</small></span></label>
        </div>
        <textarea id="aiNote" rows={2} placeholder={'ほかに伝えたいこと（なくてもOK）\n例：取引先に送る見積もりの説明です'}></textarea>
        <div className="ai-run">
          <select id="aiScope" aria-label="対象">
            <option value="page">このページ</option>
            <option value="all">このブロック文書ぜんぶ</option>
          </select>
          <button id="aiRunBtn" type="button" className="btn primary"><svg><use href="#i-sparkle"/></svg><span>添削する</span></button>
        </div>
        <details id="aiManual" className="ai-manual">
          <summary>APIキーなしで使う（claude.ai にコピペ）</summary>
          <ol>
            <li><button id="aiCopyBtn" type="button" className="btn small"><svg><use href="#i-copy"/></svg><span>頼む文をコピー</span></button></li>
            <li><a className="btn small" href="https://claude.ai/new" target="_blank" rel="noopener">claude.ai を開いて貼る</a></li>
            <li>返ってきた答えをここに貼る
              <textarea id="aiPaste" rows={3} placeholder="Claude の返事をそのまま貼り付け"></textarea>
              <button id="aiApplyBtn" type="button" className="btn small primary">反映する</button>
            </li>
          </ol>
        </details>
        <p id="aiStatus" className="ai-status" aria-live="polite"></p>
        <h3>版の履歴</h3>
        <p id="aiEmpty" className="ai-empty">添削すると、ここに版の履歴と変更点が並びます。</p>
        <ol id="aiVersions" className="ai-versions"></ol>
        <h3>変更点<span id="aiChangeCount"></span></h3>
        <div id="aiChanges" className="ai-changes"></div>
        <div id="aiBulk" className="ai-bulk" hidden>
          <button id="aiAcceptAll" type="button" className="btn small">すべてOK（印を消す）</button>
        </div>
        <p className="ai-note">「添削する」を押したときだけ、選んだ範囲の文字が Anthropic の Claude に送られます。コピペで使うときは、何も送られません。</p>
      </div>
    </aside>
  );
}
