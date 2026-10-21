import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { resolve, sep } from 'node:path';
import { access } from 'node:fs/promises';

// Vite names every file under assets/ by its content hash, so a URL there never changes meaning.
const hashedAssetCacheControl = 'public, max-age=31536000, immutable';

/** Only the compiled web directory is public; API errors never become SPA HTML. */
export async function registerStaticWeb(app: FastifyInstance, root: string) {
  const directory = resolve(root);
  const hashedAssetDirectory = resolve(directory, 'assets') + sep;
  await access(resolve(directory, 'index.html'));

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Cross-Origin-Embedder-Policy', 'require-corp');
    return payload;
  });

  await app.register(fastifyStatic, {
    root: directory,
    decorateReply: !app.hasReplyDecorator('sendFile'),
    dotfiles: 'deny',
    index: ['index.html'],
    cacheControl: false,
    // Everything else keeps the app-wide no-store, so the CDN caches hashed build files only.
    setHeaders: (reply, filePath) => {
      if (filePath.startsWith(hashedAssetDirectory))
        reply.header('Cache-Control', hashedAssetCacheControl);
    },
  });
}
