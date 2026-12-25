import { handleProofread } from './src/proofread.mjs';

// 手元で AI添削を試すときは ANTHROPIC_API_KEY を入れて起動する（公開先と同じ処理を使う）
export async function api(req, res) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request(new URL(req.url, 'http://localhost'), {
    method: req.method,
    headers: req.headers,
    body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
  });
  const out = process.env.MEKURU_FAKE_AI ? await fakeAi(request) : await handleProofread(request, process.env);
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
}

// 動作確認用：Claude を呼ばずに決まった直しを返す
async function fakeAi(request) {
  const { mode, blocks } = await request.json();
  const edits = blocks.map((b) => {
    const changes = [];
    const m = b.text.match(/です|ます|the|is/);
    if (m) changes.push({ before: m[0], after: m[0] === 'です' ? 'でございます' : m[0] === 'ます' ? 'ております' : m[0].toUpperCase(), reason: 'テスト用の直し' });
    return { id: b.id, changes };
  }).filter((e) => e.changes.length);
  const order = mode === 'structure' ? blocks.map((b) => b.id).reverse() : [];
  return new Response(JSON.stringify({ summary: 'テスト用の添削です。', edits, order }), { headers: { 'Content-Type': 'application/json' } });
}
