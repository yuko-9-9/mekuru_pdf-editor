// Cloudflare Worker の入り口。/api/* だけここで受け、ほかは組み立てた画面のファイル（dist）を返す
import { handleProofread } from './proofread.mjs';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/proofread') return handleProofread(request, env);
    if (url.pathname.startsWith('/api/')) return new Response('not found', { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
