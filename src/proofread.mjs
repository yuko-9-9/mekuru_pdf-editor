// AI添削の窓口（/api/proofread）。Cloudflare Worker と手元の server.mjs の両方から使う。
// 鍵（ANTHROPIC_API_KEY）はサーバー側だけに置き、ブラウザーには出さない。
import Anthropic from '@anthropic-ai/sdk';
import { MODES, SCHEMA, SYSTEM, userPrompt } from '../public/prompt.mjs';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

export async function handleProofread(request, env) {
  if (request.method !== 'POST') return json({ message: 'POST で送ってください' }, 405);
  if (!env.ANTHROPIC_API_KEY) {
    return json({ message: 'AI添削はまだ使えるようになっていません（公開先に ANTHROPIC_API_KEY を設定すると使えます）' }, 501);
  }
  if (env.MEKURU_PASSCODE && request.headers.get('x-mekuru-pass') !== env.MEKURU_PASSCODE) {
    return json({ message: '合言葉が違います' }, 401);
  }
  let input;
  try {
    input = await request.json();
  } catch {
    return json({ message: '送られた内容が読めませんでした' }, 400);
  }
  const mode = MODES[input?.mode] ? input.mode : 'proofread';
  const blocks = Array.isArray(input?.blocks) ? input.blocks
    .filter((b) => b && typeof b.id === 'string' && typeof b.text === 'string' && b.text.trim())
    .map((b) => ({ id: b.id.slice(0, 40), text: b.text })) : [];
  if (!blocks.length) return json({ message: '添削する文字がありません' }, 400);
  if (blocks.length > 300 || blocks.reduce((n, b) => n + b.text.length, 0) > 40000) {
    return json({ message: '一度に添削できるのは4万文字までです。「このページ」に絞ってください' }, 413);
  }
  const note = typeof input.note === 'string' ? input.note.slice(0, 1000) : '';

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const user = userPrompt(mode, note, blocks);
  try {
    const res = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: user }],
    });
    if (res.stop_reason === 'refusal') return json({ message: 'この文章は添削できませんでした' }, 422);
    if (res.stop_reason === 'max_tokens') return json({ message: '文章が長すぎて最後まで直せませんでした。「このページ」に絞ってください' }, 413);
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const out = JSON.parse(text);
    const ids = new Set(blocks.map((b) => b.id));
    return json({
      summary: String(out.summary || ''),
      edits: (out.edits || []).filter((e) => ids.has(e.id)),
      order: mode === 'structure' ? (out.order || []).filter((id) => ids.has(id)) : [],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return json({ message: 'APIキーが正しくないようです（公開先の ANTHROPIC_API_KEY を確かめてください）' }, 502);
    if (err instanceof Anthropic.RateLimitError) return json({ message: '混み合っています。少し待ってからもう一度どうぞ' }, 429);
    if (err instanceof Anthropic.APIError) return json({ message: `Claude とのやりとりで問題が起きました（${err.status ?? '通信'}）` }, 502);
    if (err instanceof SyntaxError) return json({ message: '添削の結果が読めませんでした。もう一度どうぞ' }, 502);
    throw err;
  }
}
