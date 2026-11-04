import { defineConfig } from 'vite';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';
import { app as workerApp, DEFAULT_ALLOWED_MODELS } from './worker/index';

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
          const respArrayBuffer = await response.arrayBuffer();
          res.end(Buffer.from(respArrayBuffer));
        } catch (err) {
          console.error('Worker API middleware error:', err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Internal proxy error' }));
        }
      });
    }
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), honoDevMiddleware()],
  server: {
    host: true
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
