import { useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { chatPrompt, type Mode } from '../../prompt';
import { askClaude, parseReply, savePass } from '../ai';
import { editor } from '../editorApi';
import { say, setUi, useUi } from '../ui';
import { Diff } from './MarkPop';

const MODES: { id: Mode; label: string; note: string }[] = [
  { id: 'proofread', label: '誤字・表現を直す', note: '意味は変えずに最小限' },
  { id: 'structure', label: '構成を見直す', note: '段落の順番やつなぎを整える' },
  { id: 'concise', label: '簡潔にする', note: '回りくどい所を短く' },
  { id: 'polite', label: 'ていねいにする', note: '社外向けの言い回しに' },
];
const clock = (time: number) => {
  const t = new Date(time);
  return `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`;
};

// AI添削のパネル
export function AiPanel() {
  const { ai, review } = useUi();
  const [mode, setMode] = useState<Mode>('proofread');
  const [note, setNote] = useState('');
  const [scope, setScope] = useState<'page' | 'all'>('page');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; kind?: 'busy' | 'error' }>({ text: '' });
  const [manual, setManual] = useState(false); // 「APIキーなしで使う」を開いているか
  const [reply, setReply] = useState('');
  const replyBox = useRef<HTMLTextAreaElement>(null);
  const asked = useRef<{ mode: Mode; ids: string[] | null } | null>(null); // コピーした文で頼んだこと

  async function run() {
    const blocks = await editor.aiBlocks?.(scope);
    if (!blocks) return;
    setBusy(true);
    setStatus({ kind: 'busy', text: 'Claude が読んでいます…（長い文章だと1分ほどかかります）' });
    try {
      const res = await askClaude(mode, note.trim(), blocks);
      if (res.status === 401) {
        const pass = window.prompt('添削の合言葉を入れてください（公開先で設定したもの）');
        if (pass) savePass(pass);
        setStatus({ text: pass ? 'もう一度「添削する」を押してください' : '合言葉が必要です' });
      } else if (res.status === 501) {
        setStatus({ text: 'この公開先には APIキーが入っていません。下の「APIキーなしで使う」なら、いまの Claude のプランで添削できます' });
        setManual(true);
      } else if (res.status !== 200) {
        throw new Error(res.data.message || `エラー（${res.status}）`);
      } else {
        editor.applyAi?.(mode, blocks.map((b) => b.id), res.data);
        setStatus({ text: res.data.summary ? '' : '添削しました' });
      }
    } catch (err) {
      console.error(err);
      setStatus({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  // APIキーなしで使う：頼む文をコピーして claude.ai に貼り、返事を貼り戻す
  async function copy() {
    const blocks = await editor.aiBlocks?.(scope);
    if (!blocks) return;
    const text = chatPrompt(mode, note.trim(), blocks);
    asked.current = { mode, ids: blocks.map((b) => b.id) };
    try {
      await navigator.clipboard.writeText(text);
      setStatus({ text: 'コピーしました。claude.ai のチャットに貼って送り、返ってきた答えを下に貼り付けてください' });
    } catch {
      // クリップボードが使えないときは、選んだ状態で見せる
      flushSync(() => setReply(text));
      replyBox.current!.select();
      setStatus({ text: '自動でコピーできなかったので、下の文を ⌘C / Ctrl+C でコピーして claude.ai に貼ってください（このあと返事に入れ替えます）' });
    }
  }
  function applyReply() {
    if (!reply.trim()) return say('Claude の返事を貼り付けてください');
    try {
      const job = asked.current ?? { mode, ids: null };
      editor.applyAi?.(job.mode, job.ids, parseReply(reply));
      asked.current = null;
      setReply('');
      setStatus({ text: '' });
    } catch (err) {
      setStatus({ kind: 'error', text: (err as Error).message });
    }
  }

  const { versions = [], marks = [], current } = review ?? {};
  return (
    <aside id="aiPanel" className="ai-panel" aria-label="AIで添削" hidden={!ai}>
      <div className="ai-head">
        <svg><use href="#i-sparkle"/></svg>
        <h2>AIで添削</h2>
        <button id="aiClose" type="button" className="icon-btn small" aria-label="閉じる" title="閉じる" onClick={() => setUi({ ai: false })}><svg><use href="#i-close"/></svg></button>
      </div>
      <div className="ai-body">
        <div className="ai-modes" role="radiogroup" aria-label="何をするか">
          {MODES.map((m) => (
            <label key={m.id}><input type="radio" name="aiMode" value={m.id} checked={mode === m.id} onChange={() => setMode(m.id)} /><span><b>{m.label}</b><small>{m.note}</small></span></label>
          ))}
        </div>
        <textarea id="aiNote" rows={2} placeholder={'ほかに伝えたいこと（なくてもOK）\n例：取引先に送る見積もりの説明です'} value={note} onChange={(e) => setNote(e.target.value)}></textarea>
        <div className="ai-run">
          <select id="aiScope" aria-label="対象" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
            <option value="page">このページ</option>
            <option value="all">このブロック文書ぜんぶ</option>
          </select>
          <button id="aiRunBtn" type="button" className="btn primary" disabled={busy} onClick={run}><svg><use href="#i-sparkle"/></svg><span>添削する</span></button>
        </div>
        <details id="aiManual" className="ai-manual" open={manual} onToggle={(e) => setManual(e.currentTarget.open)}>
          <summary>APIキーなしで使う（claude.ai にコピペ）</summary>
          <ol>
            <li><button id="aiCopyBtn" type="button" className="btn small" onClick={copy}><svg><use href="#i-copy"/></svg><span>頼む文をコピー</span></button></li>
            <li><a className="btn small" href="https://claude.ai/new" target="_blank" rel="noopener">claude.ai を開いて貼る</a></li>
            <li>返ってきた答えをここに貼る
              <textarea ref={replyBox} id="aiPaste" rows={3} placeholder="Claude の返事をそのまま貼り付け" value={reply} onChange={(e) => setReply(e.target.value)}></textarea>
              <button id="aiApplyBtn" type="button" className="btn small primary" onClick={applyReply}>反映する</button>
            </li>
          </ol>
        </details>
        <p id="aiStatus" className={`ai-status ${status.kind ?? ''}`} aria-live="polite">{status.text}</p>
        <h3>版の履歴</h3>
        {!versions.length && <p id="aiEmpty" className="ai-empty">添削すると、ここに版の履歴と変更点が並びます。{!review && 'このページは添削の前に編集モードに変わります。'}</p>}
        <ol id="aiVersions" className="ai-versions">
          {versions.map((v, n) => (
            <li key={n}>
              <button type="button" className={n === current ? 'ai-ver cur' : 'ai-ver'} title={n === current ? '今表示している版' : 'この版に切り替える'} onClick={() => editor.restoreVersion?.(n)}>
                <span className="mp-dot" style={{ background: v.color }}></span><span className="v-name">{v.name}</span><span className="v-time">{clock(v.time)}</span>
              </button>
              {v.summary && <p className="v-summary">{v.summary}</p>}
            </li>
          ))}
        </ol>
        <h3>変更点<span id="aiChangeCount">{marks.length ? `（${marks.length}件）` : ''}</span></h3>
        <div id="aiChanges" className="ai-changes">
          {marks.map((m) => (
            <button key={m.id} type="button" className="ai-change" style={{ '--c': m.color } as CSSProperties} onClick={() => editor.showMark?.(m.id)}>
              <Diff mark={m} />
              <p>{m.reason}</p>
            </button>
          ))}
        </div>
        <div id="aiBulk" className="ai-bulk" hidden={!marks.length}>
          <button id="aiAcceptAll" type="button" className="btn small" onClick={() => editor.acceptAllMarks?.()}>すべてOK（印を消す）</button>
        </div>
        <p className="ai-note">「添削する」を押したときだけ、選んだ範囲の文字が Anthropic の Claude に送られます。コピペで使うときは、何も送られません。</p>
      </div>
    </aside>
  );
}
