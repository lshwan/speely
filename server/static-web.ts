import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { resolve } from 'node:path';
import { access } from 'node:fs/promises';

/** Only the compiled web directory is public; API errors never become SPA HTML. */
export async function registerStaticWeb(app: FastifyInstance, root: string) {
  const directory = resolve(root);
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
  });
}
