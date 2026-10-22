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
  const store = await Store.openSqlite(':memory:');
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
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('production retains HTTPS upgrade CSP', async () => {
  const store = await Store.openSqlite(':memory:');
  const { app } = await createApp({ store, production: true });

  try {
    expect((await app.inject('/api/health')).headers['content-security-policy']).toContain(
      'upgrade-insecure-requests',
    );
  } finally {
    await app.close();
    await store.close();
  }
});

test('only hashed build assets are publicly cacheable; pages, API and models stay no-store', async () => {
  const fixtureDirectory = await mkdtemp(join(tmpdir(), 'speely-static-cache-'));

  const root = join(fixtureDirectory, 'dist');
  await mkdir(join(root, 'assets'), { recursive: true });

  await writeFile(join(root, 'index.html'), '<!doctype html><title>Static fixture</title>');
  await writeFile(join(root, 'speely-sw.js'), 'self.addEventListener("fetch", () => {});');
  await writeFile(join(root, 'assets', 'index-a1b2c3.js'), 'console.warn("fixture");');
  await writeFile(join(fixtureDirectory, 'hf_Qwen_Qwen3-0.6B.Q8_0.gguf'), 'GGUF');
  const store = await Store.openSqlite(':memory:');
  const { app } = await createApp({ store });

  try {
    await registerModelDownloads(app, store, { root: fixtureDirectory });
    await registerStaticWeb(app, root);

    for (const method of ['GET', 'HEAD'] as const) {
      const asset = await app.inject({ method, url: '/assets/index-a1b2c3.js' });
      expect(asset.statusCode).toBe(200);
      expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(asset.headers['set-cookie']).toBeUndefined();
    }

    for (const url of [
      '/',
      '/index.html',
      '/speely-sw.js',
      '/assets/missing.js',
      '/assets/%2e%2e/index.html',
      '/api/health',
      '/api/me',
      '/models/extractor.gguf',
    ]) {
      expect((await app.inject(url)).headers['cache-control'], url).toBe('no-store');
    }

    const registration = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin: 'http://127.0.0.1:5173' },
      payload: { name: '캐시', email: 'cache@example.test', password: 'cache-password-123!' },
    });
    expect(registration.statusCode).toBe(200);
    const cookie = String(registration.headers['set-cookie']).split(';')[0];

    const model = await app.inject({ url: '/models/extractor.gguf', headers: { cookie } });
    expect(model.statusCode).toBe(200);
    expect(model.headers['cache-control']).toBe('no-store');

    const me = await app.inject({ url: '/api/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.headers['cache-control']).toBe('no-store');
  } finally {
    await app.close();
    await store.close();
    await rm(fixtureDirectory, { recursive: true, force: true });
  }
});
