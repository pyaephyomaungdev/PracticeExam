import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
// KaTeX stylesheet, self-hosted (fonts fetch on use). Eager CSS, lazy JS: the katex JS module
// itself loads on demand via src/lib/katexLoader.ts (PERF-05) — keeping the 262 kB JS chunk out
// of first paint while the math styling ships with the main CSS.
import 'katex/dist/katex.min.css';
import App from './App.tsx';
import { installStaleBuildRecovery } from './lib/staleBuildRecovery';

// Repairs tabs left running an old build after a redeploy.
installStaleBuildRecovery();

// The offline service worker is registered by App once the student enters the app (any route
// outside the marketing pages), so a landing-page visit never downloads the offline cache.
// A worker installed on an earlier app visit still controls every page, offline included.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>
);
