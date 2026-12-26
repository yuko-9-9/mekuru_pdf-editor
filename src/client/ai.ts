import type { Mode, Paragraph } from '../prompt';

// Claude の返事。直す所と、「構成を見直す」のときは段落の新しい順番
export type Reply = {
  summary?: string;
  edits?: { id: string; changes?: { before: string; after: string; reason?: string }[] }[];
  order?: string[];
};

const PASS = 'mekuru.aiPass'; // 公開先で決めた合言葉
export const savePass = (pass: string) => localStorage.setItem(PASS, pass);

// 公開先のサーバー（/api/proofread）を通して Claude に頼む
export async function askClaude(mode: Mode, note: string, blocks: Paragraph[]) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const pass = localStorage.getItem(PASS);
  if (pass) headers['X-Mekuru-Pass'] = pass;
  const res = await fetch('./api/proofread', { method: 'POST', headers, body: JSON.stringify({ mode, note, blocks }) }).catch(() => {
    throw new Error('つながりませんでした。ネットにつながっているか確かめてください');
  });
  const data: Reply & { message?: string } = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

// claude.ai からコピーした返事を読む。前後に説明がついていてもよい
export function parseReply(text: string): Reply {
  const body = text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? text;
  const start = body.indexOf('{'), end = body.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('返事の中に結果（{ から始まる部分）が見つかりません');
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    throw new Error('返事の形が崩れているようです。Claude に「JSONだけで返して」と頼み直してください');
  }
}
