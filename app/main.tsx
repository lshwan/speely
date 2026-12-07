import { DeletionRecoveryNotice } from './account/DeletionRecoveryNotice';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { startOfflineShell } from './offline/offline-shell';
import './styles/tokens.css';
import './styles/fonts.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/auth.css';
import './styles/dashboard.css';
import './styles/ledger.css';
import './styles/import.css';
import './styles/settings.css';
import './styles/touch.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <DeletionRecoveryNotice />
    <App />
  </React.StrictMode>,
);

if (import.meta.env.PROD) {
  void startOfflineShell().catch(() => {
    // Optional on the web; on native the build's own worker also removes an older shell.
  });
}
