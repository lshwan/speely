import { DeletionRecoveryNotice } from './account/DeletionRecoveryNotice';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { startOfflineShell } from './offline/offline-shell';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <DeletionRecoveryNotice />
    <App />
  </React.StrictMode>,
);

if (import.meta.env.PROD) {
  void startOfflineShell().catch(() => {
    // Offline availability is optional; a failed install must not block login.
  });
}
