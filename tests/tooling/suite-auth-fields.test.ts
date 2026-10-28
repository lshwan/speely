import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import {
  stripAuthFieldHints,
  suiteAuthFieldsPlugin,
} from '../../scripts/build/suite-auth-fields-plugin';
import { stallExperimentSetup } from '../../scripts/device/ios/stall-experiment';

const authFieldMarkup = [
  'Object.assign(globalThis, { authFields: (signup: boolean) => [',
  '  <input name="name" autoComplete="nickname" />,',
  '  <input type="email" name="email" autoComplete="email" />,',
  "  <input type=\"password\" autoComplete={signup ? 'new-password' : 'current-password'} />,",
  '] });',
].join('\n');

/** Builds a one-module app whose `app/App.tsx` holds the given source; returns the emitted JS. */
async function buildAuthForm(options: {
  source: string;
  setting: string | undefined;
  mode: string;
}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'speely-auth-fields-'));
  try {
    await mkdir(join(root, 'app'));
    await writeFile(join(root, 'app/App.tsx'), options.source);
    await writeFile(
      join(root, 'index.html'),
      '<!doctype html><title>auth</title><script type="module" src="/app/App.tsx"></script>',
    );
    await build({
      root,
      mode: options.mode,
      configFile: false,
      logLevel: 'silent',
      plugins: [suiteAuthFieldsPlugin(options.setting)],
      build: {
        outDir: join(root, 'dist'),
        minify: false,
        rolldownOptions: { external: [/^react/] },
      },
    });
    const assets = await readdir(join(root, 'dist/assets'));
    const scripts = assets.filter(name => name.endsWith('.js'));
    const emitted = await Promise.all(
      scripts.map(name => readFile(join(root, 'dist/assets', name), 'utf8')),
    );
    return emitted.join('\n');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe('the bare auth-field variant', () => {
  it('finds every hint it strips exactly once in the real auth form', async () => {
    const stripped = stripAuthFieldHints(await readFile('app/App.tsx', 'utf8'));

    expect(stripped).not.toContain('autoComplete="nickname"');
    expect(stripped).not.toContain('autoComplete="email"');
    expect(stripped).not.toContain('new-password');
    expect(stripped).toContain('type="password"');
  });

  it('refuses a source where a hint is missing, so a renamed field fails the build', () => {
    expect(() => stripAuthFieldHints(authFieldMarkup.replace('autoComplete="email"', ''))).toThrow(
      'has 0 copies of autoComplete="email"',
    );
  });

  it('builds the auth fields bare only when the suite asks for it', async () => {
    const bare = await buildAuthForm({
      source: authFieldMarkup,
      setting: 'bare',
      mode: 'native-debug',
    });
    const product = await buildAuthForm({
      source: authFieldMarkup,
      setting: undefined,
      mode: 'native-debug',
    });

    expect(bare).not.toContain('autoComplete');
    expect(bare).not.toContain('type: "email"');
    expect(bare).toContain('type: "password"');
    expect(product).toContain('autoComplete: "nickname"');
    expect(product).toContain('type: "email"');
    expect(product).toContain('"current-password"');
  });

  it.each(['native-release', 'production'])('refuses a bare %s build', async mode => {
    await expect(buildAuthForm({ source: authFieldMarkup, setting: 'bare', mode })).rejects.toThrow(
      "SPEELY_SUITE_AUTH_FIELDS=bare is for the iOS suite's native-debug build only",
    );
  });

  it('refuses a setting it does not know', () => {
    expect(() => suiteAuthFieldsPlugin('none')).toThrow();
  });
});

describe('the iOS suite stall experiments', () => {
  it('keeps the product auth fields and the quiet keyboard on a plain suite run', () => {
    expect(stallExperimentSetup(undefined)).toEqual({ keyboard: 'quiet', authFields: 'product' });
  });

  it('removes one suspect per experiment', () => {
    expect(stallExperimentSetup('form-autofill-off')).toEqual({
      keyboard: 'quiet-without-form-autofill',
      authFields: 'product',
    });
    expect(stallExperimentSetup('bare-auth-fields')).toEqual({
      keyboard: 'quiet',
      authFields: 'bare',
    });
  });
});
