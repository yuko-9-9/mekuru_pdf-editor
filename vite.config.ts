import react from '@vitejs/plugin-react';
import { defineConfig, type Connect, type Plugin } from 'vite';
import { api } from './dev-api.mjs';

// 手元で /api/ を受ける（公開先では src/worker.mjs が受ける）
function localApi(): Plugin {
  const use = (middlewares: Connect.Server) => {
    middlewares.use((req, res, next) => {
      if (!req.url?.startsWith('/api/')) return next();
      api(req, res).catch(next);
    });
  };
  return {
    name: 'local-api',
    configureServer: (server) => use(server.middlewares),
    configurePreviewServer: (server) => use(server.middlewares),
  };
}

const port = Number(process.env.PORT) || 8123;

export default defineConfig({
  plugins: [react(), localApi()],
  server: { port },
  preview: { port },
  build: { target: 'es2022' },
});
