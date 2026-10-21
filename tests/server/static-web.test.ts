import { test, expect } from 'vitest';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server/app';
import { Store } from '../../server/store';
import { registerModelDownloads } from '../../server/model/model-downloads';
import { registerStaticWeb } from '../../server/static-web';

test('compiled web serves with model isolation headers and preserves API boundaries', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'speely-static-'));

  const root = join(dir, 'dist');
  await mkdir(root);

  await writeFile(join(root, 'index.html'), '<!doctype html><title>Static fixture</title>');
  await writeFile(join(root, 'worker.wasm'), new Uint8Array([0, 97, 115, 109]));
  await writeFile(join(dir, 'secret.txt'), 'PRIVATE_OUTSIDE_BUILD');
  await writeFile(join(root, '.env'), 'PRIVATE_DOTFILE');
  const store = new Store(':memory:');
  const { app } = await createApp({ store });

  try {
    await registerModelDownloads(app, store, { root: dir });
    await registerStaticWeb(app, root);
    const home = await app.inject('/');

    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('Static fixture');

    expect(home.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(home.headers['cross-origin-embedder-policy']).toBe('require-corp');
    expect(home.headers['content-security-policy']).toContain(
      "script-src 'self' 'wasm-unsafe-eval'",
    );
    expect(home.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
    expect(home.headers['cache-control']).toBe('no-store');

    const wasm = await app.inject('/worker.wasm');
    expect(wasm.statusCode).toBe(200);
    expect(wasm.headers['content-type']).toContain('application/wasm');

    expect((await app.inject('/api/me')).statusCode).toBe(401);
    expect((await app.inject('/models/extractor.gguf')).statusCode).toBe(401);

    for (const url of ['/.env', '/%2e%2e/secret.txt', '/missing.js', '/models/nonexistent.gguf']) {
      const response = await app.inject(url);
      expect(response.statusCode).toBeGreaterThanOrEqual(400);

      expect(response.body).not.toContain('PRIVATE_');
      expect(response.body).not.toContain('Static fixture');
    }

    const attack = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin: 'https://untrusted.example' },
      payload: { name: 'test', email: 'test@example.test', password: 'test-password-123!' },
    });

    expect(attack.statusCode).toBe(403);
  } finally {
    await app.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('production retains HTTPS upgrade CSP', async () => {
  const store = new Store(':memory:');
  const { app } = await createApp({ store, production: true });

  try {
    expect((await app.inject('/api/health')).headers['content-security-policy']).toContain(
      'upgrade-insecure-requests',
    );
  } finally {
    await app.close();
    store.close();
  }
});
