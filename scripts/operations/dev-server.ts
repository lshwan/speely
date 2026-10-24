// npm run dev:server: the API for local development, reading card text with the real Jev.
import { requireJevKey } from './jev-key';

requireJevKey(process.env, 'The development server');

// Imported after the check: a static import would start the server before it.
await import('../../server/index.ts');
