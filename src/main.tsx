import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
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
