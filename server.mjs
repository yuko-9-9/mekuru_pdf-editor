import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleProofread } from './src/proofread.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const port = Number(process.env.PORT) || 8123;

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

// 手元で AI添削を試すときは ANTHROPIC_API_KEY を入れて起動する（公開先と同じ処理を使う）
async function api(req, res) {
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

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) { await api(req, res); return; }
    let p = decodeURIComponent(url.pathname);
    if (p === '/') p = '/index.html';
    const file = path.normalize(path.join(root, p));
    if (!file.startsWith(root)) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});

server.listen(port, () => {
  console.log(`mekuru_pdf-editor: http://localhost:${port}/`);
});
