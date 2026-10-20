import { DeletionRecoveryNotice } from './account/DeletionRecoveryNotice';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <DeletionRecoveryNotice />
    <App />
  </React.StrictMode>,
);

// Native apps already bundle their shell; development uses the live server.
if (
  import.meta.env.PROD &&
  !import.meta.env.MODE.startsWith('native') &&
  'serviceWorker' in navigator &&
  window.isSecureContext
) {
  void navigator.serviceWorker.register('/speely-sw.js', { updateViaCache: 'none' }).catch(() => {
    // Offline availability is optional; a failed install must not block login.
  });
}
