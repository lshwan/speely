import type { FastifyInstance } from 'fastify';
import { readFile } from 'node:fs/promises';
import { accountDeletionPath, privacyPolicyPath } from '../../domain/policy-pages';

const policyPages = [
  { path: privacyPolicyPath, file: 'privacy.html' },
  { path: accountDeletionPath, file: 'account-deletion.html' },
] as const;

/** The public privacy policy and account-deletion instructions the store listings link to. */
export async function registerPolicyPageRoutes(app: FastifyInstance): Promise<void> {
  for (const page of policyPages) {
    const html = await readFile(new URL(page.file, import.meta.url), 'utf8');
    app.get(page.path, async (_request, reply) =>
      reply.type('text/html; charset=utf-8').send(html),
    );
  }
}
