import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Logger, Plugin, Rollup } from 'vite';
import { app as workerApp, DEFAULT_ALLOWED_MODELS } from './worker/index';

// Heavy libraries an exam never loads (Studio file parsing, PPTX and QTI export). They stay out
// of the precache list; the service worker caches them on first use.
const OPTIONAL_PACKAGE = /[\\/]node_modules[\\/](pdfjs-dist|pptxgenjs|jszip|mammoth)[\\/]/;

/**
 * Modules reachable from the entry without entering an optional package. Chunk names and
 * facades are not reliable for this: Mammoth lands in an `index-*.js` chunk with no facade.
 */
function offlineModuleIds(ctx: Rollup.PluginContext): Set<string> {
  const reached = new Set<string>();
  const pending = [...ctx.getModuleIds()].filter((id) => ctx.getModuleInfo(id)?.isEntry);
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (reached.has(id) || OPTIONAL_PACKAGE.test(id)) continue;
    reached.add(id);
    const info = ctx.getModuleInfo(id);
    if (info) pending.push(...info.importedIds, ...info.dynamicallyImportedIds);
  }
  return reached;
}

function isPrecacheable(file: Rollup.OutputAsset | Rollup.OutputChunk, offline: Set<string>) {
  if (file.fileName.endsWith('.map')) return false;
  // KaTeX ships every font as .woff2, .woff and .ttf; browsers that run the app use the .woff2.
  if (/KaTeX_[^/]*\.(ttf|woff)$/.test(file.fileName)) return false;
  if (file.type === 'asset') {
    return !file.originalFileNames.some((name) => OPTIONAL_PACKAGE.test(`/${name}`));
  }
  return file.moduleIds.length === 0 || file.moduleIds.some((id) => offline.has(id));
}

const byteLength = (file: Rollup.OutputAsset | Rollup.OutputChunk) =>
  file.type === 'chunk' ? Buffer.byteLength(file.code) : Buffer.byteLength(file.source);

/**
 * Writes the build's asset list into dist/sw.js so the service worker precaches every chunk an
 * offline exam can load, not only the ones fetched since the last deploy (public/sw.js holds
 * the marker lines).
 */
function swPrecacheManifest(): Plugin {
  let assetsDir = 'assets';
  let logger: Logger | undefined;
  return {
    name: 'sw-precache-manifest',
    apply: 'build',
    configResolved(config) {
      assetsDir = config.build.assetsDir;
      logger = config.logger;
    },
    writeBundle(options, bundle) {
      const offline = offlineModuleIds(this);
      const files = Object.values(bundle).filter(
        (file) => file.fileName.startsWith(`${assetsDir}/`) && isPrecacheable(file, offline)
      );
      if (files.length === 0) this.error(`no precacheable files under ${assetsDir}/`);
      const urls = files.map((file) => `/${file.fileName}`).sort();
      const buildId = createHash('sha256').update(urls.join('\n')).digest('hex').slice(0, 12);

      const swPath = path.join(options.dir ?? 'dist', 'sw.js');
      if (!fs.existsSync(swPath)) this.error(`${swPath} not found (copied from public/sw.js)`);
      const source = fs.readFileSync(swPath, 'utf8');
      const listMarker = /^const PRECACHE_URLS = \[\]; \/\/ __PRECACHE_MANIFEST__$/m;
      const idMarker = /^const BUILD_ID = 'dev'; \/\/ __BUILD_ID__$/m;
      if (!listMarker.test(source) || !idMarker.test(source)) {
        this.error(`${swPath} is missing the __PRECACHE_MANIFEST__ or __BUILD_ID__ marker line`);
      }
      const output = source
        .replace(listMarker, () => `const PRECACHE_URLS = ${JSON.stringify(urls)};`)
        .replace(idMarker, () => `const BUILD_ID = '${buildId}';`);
      fs.writeFileSync(swPath, output);

      const kB = (files.reduce((sum, file) => sum + byteLength(file), 0) / 1024).toFixed(1);
      logger?.info(`sw.js precache: ${urls.length} files, ${kB} kB (build ${buildId})`);
    }
  };
}

function honoDevMiddleware(): Plugin {
  return {
    name: 'hono-cloudflare-worker-middleware',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/')) {
          return next();
        }
        try {
          const protocol = 'http';
          const host = req.headers.host || 'localhost:5173';
          const url = new URL(req.url, `${protocol}://${host}`);

          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (Array.isArray(value)) {
              value.forEach((v) => headers.append(key, v));
            } else if (typeof value === 'string') {
              headers.set(key, value);
            }
          }

          let bodyBuffer: Buffer | undefined;
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            bodyBuffer = Buffer.concat(chunks);
          }

          const fetchReq = new Request(url.toString(), {
            method: req.method,
            headers,
            body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined
          });

          const env = {
            OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '',
            ALLOWED_MODELS: process.env.ALLOWED_MODELS || DEFAULT_ALLOWED_MODELS.join(',')
          };

          const response = await workerApp.fetch(fetchReq, env);
          res.statusCode = response.status;
          response.headers.forEach((val, key) => {
            res.setHeader(key, val);
          });
          // Forward chunk by chunk so `?stream=1` chat reaches the browser as it is generated.
          if (response.body) {
            const reader = response.body.getReader();
            // The browser went away (e.g. Stop): stop reading so the worker stream is cancelled.
            res.on('close', () => void reader.cancel().catch(() => {}));
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              res.write(value);
            }
          }
          res.end();
        } catch (err) {
          console.error('Worker API middleware error:', err);
          if (res.headersSent) {
            // The body failed mid-stream: the status line is already out, so drop the connection.
            res.destroy();
            return;
          }
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Internal proxy error' }));
        }
      });
    }
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), honoDevMiddleware(), swPrecacheManifest()],
  server: {
    // The /api middleware spends OPENROUTER_API_KEY as the shared key, so listening on the LAN
    // is opt-in: VITE_LAN=1 npm run dev.
    host: process.env.VITE_LAN === '1' ? true : 'localhost'
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  build: {
    // Split the heavy, rarely-changing libraries into their own long-lived chunks so a code
    // change does not force students to re-download KaTeX on 3G. PDF.js and Mammoth are
    // dynamically imported by lib/documentParser.ts and stay out of the initial load entirely.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          // @xyflow/react must split BEFORE the /react/ rule: its package path contains
          // "/react/" and would otherwise drag the canvas library into vendor-react even
          // though its only consumer is a lazy route (plan 017).
          if (id.includes('@xyflow/react')) return 'vendor-flow';
          if (id.includes('react-router') || id.includes('/react/') || id.includes('react-dom')) {
            return 'vendor-react';
          }
          if (id.includes('dexie')) return 'vendor-db';
          // CSS stays on the eager graph — a lazy-chunk CSS would force Vite to preload the
          // whole vendor-math JS chunk with it (defeating the lazy load). The id can carry a
          // `?used` query suffix, hence the regex instead of endsWith.
          if (id.includes('katex') && !/\.css($|\?)/.test(id)) return 'vendor-math';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (id.includes('@radix-ui') || id.includes('/radix-ui/')) return 'vendor-ui';
          return undefined;
        }
      }
    },
    chunkSizeWarningLimit: 700
  }
});
