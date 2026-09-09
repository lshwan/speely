import {DeletionRecoveryNotice} from './DeletionRecoveryNotice';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
createRoot(document.getElementById('root')!).render(<React.StrictMode><DeletionRecoveryNotice/><App/></React.StrictMode>);
