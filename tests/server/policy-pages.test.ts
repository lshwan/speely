import { expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server/app';
import { registerStaticWeb } from '../../server/static-web';
import { openTestStore } from './test-store';
import { categoryPolicySection } from '../../domain/policy-pages';

const policyPages = [
  { path: '/privacy', heading: '개인정보 처리방침' },
  { path: '/account-deletion', heading: '계정 삭제' },
] as const;

/** What a reader of the page reads: the article's text, one block per line, markup folded away. */
function legalText(html: string): string {
  const article = /<article>([\s\S]*)<\/article>/.exec(html);
  expect(article).not.toBeNull();
  return (article?.[1] ?? '')
    .split(/<\/(?:h[1-6]|p|li|th|td)>/)
    .map(block =>
      block
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(block => block.length > 0)
    .join('\n');
}

async function withApp(
  check: (app: Awaited<ReturnType<typeof createApp>>['app']) => Promise<void>,
) {
  const server = await createApp({ store: await openTestStore(), production: true });
  try {
    await check(server.app);
  } finally {
    await server.app.close();
    await server.store.close();
  }
}

it('serves each policy page as Korean HTML to a visitor without a session', async () => {
  await withApp(async app => {
    for (const page of policyPages) {
      const response = await app.inject(page.path);

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(response.body).toMatch(/^<!doctype html>/i);
      expect(response.body).toContain('<html lang="ko">');
      expect(response.body).toContain(`<h1>${page.heading}`);
      expect(response.body).toContain('mailto:support@speely.app');
    }
  });
});

it('keeps the legal wording of each page word for word', async () => {
  await withApp(async app => {
    for (const page of policyPages)
      await expect(legalText((await app.inject(page.path)).body)).toMatchFileSnapshot(
        `./__snapshots__/policy-pages${page.path}.txt`,
      );
  });
});

it('links each policy page back to the app', async () => {
  await withApp(async app => {
    for (const page of policyPages)
      expect((await app.inject(page.path)).body).toContain('<a class="policy-home" href="/">');
  });
});

it('keeps the policy pages free of scripts, outside resources and tracking', async () => {
  await withApp(async app => {
    for (const page of policyPages) {
      const response = await app.inject(page.path);
      const body = response.body;

      expect(response.statusCode).toBe(200);

      expect(body).not.toMatch(/<script|<iframe|<img|<link|<object|<embed|@import|url\(/i);
      expect(body).not.toMatch(/\son[a-z]+=/i);
      const references = [...body.matchAll(/(?:href|src|action)="([^"]*)"/g)].map(
        match => match[1],
      );
      for (const reference of references)
        expect(reference).toMatch(
          /^(?:\/[a-z-]*(?:#[a-z-]+)?|#[a-z-]+|mailto:support@speely\.app)$/,
        );
      expect(response.headers['content-security-policy']).toContain("default-src 'self'");
      expect(response.headers['set-cookie']).toBeUndefined();
    }
  });
});

const deliversToMain =
  process.env.GITHUB_BASE_REF === 'main' ||
  (process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REF_NAME === 'main');

it.runIf(deliversToMain)(
  'ships to main with every placeholder in the policy pages filled',
  async () => {
    await withApp(async app => {
      for (const page of policyPages)
        expect((await app.inject(page.path)).body).not.toContain('[확인 필요');
    });
  },
);

it('links the privacy policy to the account-deletion page', async () => {
  await withApp(async app => {
    expect((await app.inject('/privacy')).body).toContain('href="/account-deletion"');
  });
});

it('has the categorization section the sign-up and import screens link to', async () => {
  await withApp(async app => {
    expect((await app.inject('/privacy')).body).toContain(`id="${categoryPolicySection}"`);
  });
});

it('serves the policy pages, not the app shell, when the compiled web is mounted', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'speely-policy-'));
  await mkdir(join(directory, 'dist'));
  await writeFile(join(directory, 'dist', 'index.html'), '<!doctype html><title>App shell</title>');
  try {
    await withApp(async app => {
      await registerStaticWeb(app, join(directory, 'dist'));
      for (const page of policyPages) {
        const response = await app.inject(page.path);
        expect(response.statusCode).toBe(200);
        expect(response.body).not.toContain('App shell');
      }
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
