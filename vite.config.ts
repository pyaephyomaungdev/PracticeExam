import { defineConfig } from 'vite';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';
import { app as workerApp } from './worker/index';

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
            ALLOWED_MODELS:
              process.env.ALLOWED_MODELS ||
              'google/gemini-2.5-flash,google/gemini-2.0-flash-001,deepseek/deepseek-chat,meta-llama/llama-3.3-70b-instruct,openai/gpt-4o-mini,google/gemini-2.0-flash-lite-preview-02-05:free'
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
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  }
});
