import { expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { nativeShellWorker, offlineShellPlugin } from '../../scripts/build/offline-shell-plugin';

/** The `--mode` a native build script passes to `npm run build`. */
async function buildModeOf(script: string): Promise<string> {
  const source = await readFile(script, 'utf8');
  const mode = /'--mode',\s*'([^']+)'/.exec(source)?.[1];
  if (mode === undefined) throw new Error(`${script} passes no --mode`);
  return mode;
}

async function shellWorkerBuiltIn(mode: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'speely-shell-mode-'));

  try {
    await writeFile(join(root, 'index.html'), '<!doctype html><title>shell</title>');
    await build({
      root,
      mode,
      configFile: false,
      logLevel: 'silent',
      plugins: [offlineShellPlugin()],
      build: { outDir: join(root, 'dist') },
    });
    return await readFile(join(root, 'dist/speely-sw.js'), 'utf8');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

it.each(['scripts/build/native-release.ts', 'scripts/build/native-debug.ts'])(
  '%s builds the worker that removes an older shell, never the caching one',
  async script => {
    expect(await shellWorkerBuiltIn(await buildModeOf(script))).toBe(nativeShellWorker);
  },
);

it('the web build writes the caching shell worker', async () => {
  const worker = await shellWorkerBuiltIn('production');

  expect(worker).not.toBe(nativeShellWorker);
  expect(worker).toContain('"/index.html"');
});
