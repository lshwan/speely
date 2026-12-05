import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build } from 'vite';
import {
  authFormModule,
  plainTextAuthFields,
  stripAuthFieldHints,
  suiteAuthFieldsPlugin,
} from '../../scripts/build/suite-auth-fields-plugin';
import { webSourceHashes } from '../../scripts/build/web-build-evidence';
import {
  stallExperimentSetup,
  suiteRunnerVariables,
} from '../../scripts/device/ios/stall-experiment';
import { verifySuiteReportWebBuild } from '../../scripts/device/ios/suite-build-evidence';

const authFieldMarkup = [
  'Object.assign(globalThis, { authFields: (signup: boolean) => [',
  '  <input name="name" autoComplete="nickname" />,',
  '  <input type="email" name="email" autoComplete="email" />,',
  "  <input type=\"password\" autoComplete={signup ? 'new-password' : 'current-password'} />,",
  '] });',
].join('\n');

/** The environment native-debug.ts gives the iOS suite's build. */
const iosSuiteBuild = {
  SPEELY_NATIVE_PLATFORM: 'ios',
  VITE_API_ORIGIN: 'http://127.0.0.1:8796',
} as const;

const bareIosSuiteBuild = { ...iosSuiteBuild, SPEELY_SUITE_AUTH_FIELDS: 'bare' } as const;

/** Builds a one-module app whose auth form module holds the given source; returns the emitted JS. */
async function buildAuthForm(options: {
  source: string;
  environment: Readonly<Record<string, string | undefined>>;
  mode: string;
}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'speely-auth-fields-'));
  try {
    await mkdir(join(root, dirname(authFormModule)), { recursive: true });
    await writeFile(join(root, authFormModule), options.source);
    await writeFile(
      join(root, 'index.html'),
      `<!doctype html><title>auth</title><script type="module" src="/${authFormModule}"></script>`,
    );
    await build({
      root,
      mode: options.mode,
      configFile: false,
      logLevel: 'silent',
      plugins: [suiteAuthFieldsPlugin(options.environment)],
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
    const stripped = stripAuthFieldHints(await readFile(authFormModule, 'utf8'));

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
      environment: bareIosSuiteBuild,
      mode: 'native-debug',
    });
    const product = await buildAuthForm({
      source: authFieldMarkup,
      environment: iosSuiteBuild,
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
    await expect(
      buildAuthForm({ source: authFieldMarkup, environment: bareIosSuiteBuild, mode }),
    ).rejects.toThrow(`not a build in mode ${mode}`);
  });

  it.each([
    ['an Android phone build', { SPEELY_NATIVE_PLATFORM: 'android' }, 'platform android'],
    ['a build for both platforms', { SPEELY_NATIVE_PLATFORM: undefined }, 'platform all'],
    [
      'an iOS build pointed at an HTTPS API',
      { VITE_API_ORIGIN: 'https://speely.example' },
      'API origin https://speely.example',
    ],
    [
      'an Android emulator loopback build',
      { SPEELY_NATIVE_PLATFORM: 'android', VITE_API_ORIGIN: 'http://10.0.2.2:8787' },
      'platform android',
    ],
  ])('refuses a bare native-debug build for %s', async (_case, overrides, refusal) => {
    await expect(
      buildAuthForm({
        source: authFieldMarkup,
        environment: { ...bareIosSuiteBuild, ...overrides },
        mode: 'native-debug',
      }),
    ).rejects.toThrow(`not a build for ${refusal}`);
  });

  it('turns the real auth form’s one password input into plain text, hints stripped', async () => {
    const plain = plainTextAuthFields(await readFile(authFormModule, 'utf8'));

    expect(plain).not.toContain('type="password"');
    expect(plain).not.toContain('current-password');
    expect(plain).toContain('type="text"');
  });

  it('builds the password as plain text only when the suite asks for it', async () => {
    const plain = await buildAuthForm({
      source: authFieldMarkup,
      environment: { ...iosSuiteBuild, SPEELY_SUITE_AUTH_FIELDS: 'bare-text-password' },
      mode: 'native-debug',
    });

    expect(plain).not.toContain('autoComplete');
    expect(plain).not.toContain('type: "password"');
    expect(plain).toContain('type: "text"');
  });

  it('refuses a plain-text password in a release build', async () => {
    await expect(
      buildAuthForm({
        source: authFieldMarkup,
        environment: { ...iosSuiteBuild, SPEELY_SUITE_AUTH_FIELDS: 'bare-text-password' },
        mode: 'native-release',
      }),
    ).rejects.toThrow('SPEELY_SUITE_AUTH_FIELDS=bare-text-password is for the iOS suite');
  });

  it('refuses a setting it does not know', () => {
    expect(() => suiteAuthFieldsPlugin({ SPEELY_SUITE_AUTH_FIELDS: 'none' })).toThrow();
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
    expect(stallExperimentSetup('text-auth-password')).toEqual({
      keyboard: 'quiet',
      authFields: 'bare-text-password',
    });
  });

  it('tells the UI tests which auth fields the build carries', () => {
    expect(suiteRunnerVariables(stallExperimentSetup(undefined))).toEqual({
      SPEELY_SUITE_AUTH_FIELDS: 'product',
    });
    expect(suiteRunnerVariables(stallExperimentSetup('text-auth-password'))).toEqual({
      SPEELY_SUITE_AUTH_FIELDS: 'bare-text-password',
    });
  });
});

describe('a suite case report’s web build', () => {
  it('passes a bare build only in a report of a run that built one', async () => {
    const bareEvidence = {
      version: 1,
      sourceSha256: await webSourceHashes(),
      authFields: 'bare',
    };

    await expect(
      verifySuiteReportWebBuild({ webBuildEvidence: bareEvidence, authFields: 'bare' }),
    ).resolves.toMatchObject({ matched: true });
    await expect(
      verifySuiteReportWebBuild({ webBuildEvidence: bareEvidence, authFields: 'product' }),
    ).rejects.toThrow('Web build has bare auth fields, not the product ones');
    await expect(verifySuiteReportWebBuild({ webBuildEvidence: bareEvidence })).rejects.toThrow();
  });
});
