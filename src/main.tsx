import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
// KaTeX stylesheet, self-hosted (fonts fetch on use). Eager CSS, lazy JS: the katex JS module
// itself loads on demand via src/lib/katexLoader.ts (PERF-05) — keeping the 262 kB JS chunk out
// of first paint while the math styling ships with the main CSS.
import 'katex/dist/katex.min.css';
import App from './App.tsx';
import { registerServiceWorker } from './lib/serviceWorker';
import { installStaleBuildRecovery } from './lib/staleBuildRecovery';

// Repairs tabs left running an old build after a redeploy.
installStaleBuildRecovery();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>
);

// Caches the app shell so a compiled bank can be practised with no network at all.
registerServiceWorker();
