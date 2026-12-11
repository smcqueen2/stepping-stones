import { defineConfig, loadEnv } from 'vite';
import { dataEndpoint } from './src/lib/data-source';
import { reportsEndpoint } from './src/lib/report-contract';
import { serveLevelHistory } from './workers/data-refresh/src/level-history.ts';
import type { Connect } from 'vite';
import { siteEntries, sitePages } from './scripts/site-pages';

function installLevelHistoryPreview(middlewares: Connect.Server) {
  middlewares.use(async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/data/levels.json') return next();
    const result = await serveLevelHistory(new Request(url, { method: req.method }), {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    });
    try {
      const body = Buffer.from(await result.arrayBuffer());
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(body);
    } catch (error) {
      next(error);
    }
  });
}

export default defineConfig(({ mode }) => {
  // Reject credential-bearing or invalid endpoint settings before they enter a public bundle.
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const snapshot = new URL(dataEndpoint(env.VITE_DATA_ENDPOINT));
  reportsEndpoint(env.VITE_REPORTS_ENDPOINT);
  return {
    base: './',
    appType: 'mpa',
    build: { rolldownOptions: { input: siteEntries } },
    plugins: [
      sitePages(),
      { name: 'level-history-preview', configureServer: server => installLevelHistoryPreview(server.middlewares) },
      {
        name: 'dev-scene-controls',
        apply: 'build',
        transformIndexHtml: html => html.replace(/^[ \t]*<!-- dev:scene -->[\s\S]*?<!-- \/dev:scene -->\r?\n/m, ''),
      },
    ],
    server: { proxy: {
      // The public Worker only allows the Pages origin. Dev browsers fetch through Vite.
      '^/data/snapshot\\.json(?:\\?|$)': {
        target: snapshot.origin,
        changeOrigin: true,
        configure: proxy => proxy.on('proxyReq', request => request.removeHeader('Origin')),
      },
      '/api/reports': { target: 'http://127.0.0.1:8788' },
    } } };
});
