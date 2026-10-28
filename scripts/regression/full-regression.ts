import { spawn } from 'node:child_process';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const runId = Date.now();

const prefix = `reports/full-regression-${runId}`;

await mkdir('reports', { recursive: true });

async function fingerprint() {
  const walk = async (dir: string): Promise<string[]> => {
    const entries = await readdir(dir, { withFileTypes: true });

    return (
      await Promise.all(
        entries.map(async entry => {
          const path = `${dir}/${entry.name}`;
          if (entry.isSymbolicLink()) throw new Error(`Unexpected symlink: ${path}`);
          return entry.isDirectory() ? walk(path) : [path];
        }),
      )
    ).flat();
  };

  const files = [
    ...(await Promise.all(['app', 'domain', 'server', 'db', 'tests', 'security'].map(walk))).flat(),
    'package.json',
    'package-lock.json',
    'vite.config.ts',
    'scripts/build/offline-shell-plugin.ts',
    'scripts/build/suite-auth-fields-plugin.ts',
    'vitest.config.ts',
    'playwright.config.ts',
    'tsconfig.json',
    'index.html',
    'scripts/regression/full-regression.ts',
  ];
  return Object.fromEntries(
    await Promise.all(
      files.sort().map(async file => [
        file,
        createHash('sha256')
          .update(await readFile(file))
          .digest('hex'),
      ]),
    ),
  );
}

const before = await fingerprint();

await writeFile(`${prefix}-source.json`, JSON.stringify(before, null, 2) + '\n');

const evidence = {
  startedAt: new Date().toISOString(),
  pid: process.pid,
  prefix,
  sourceFiles: Object.keys(before).length,
  steps: [] as { command: string; exitCode: number | null }[],
  finishedAt: null as string | null,
  changed: [] as string[],
  stats: null as unknown,
  passed: false,
  scope:
    'Current full default desktop/mobile Chromium UI suite, actual API plus unit/server/type/build checks. Opt-in model tests are separate; UI tests may use model doubles. No native/physical-device/issuer qualification.',
};

await writeFile('reports/full-regression-active.json', JSON.stringify(evidence, null, 2) + '\n');

async function run(command: string, args: string[]) {
  console.log('Running', command, ...args);

  const code = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', resolve);
  });

  evidence.steps.push({ command: [command, ...args].join(' '), exitCode: code });
  if (code !== 0) throw new Error(`Command failed: ${command} ${args.join(' ')} (${code})`);
}

try {
  await run('npm', ['run', 'check']);
  await run('npx', ['playwright', 'test']);

  const bytes = await readFile('reports/browser-results.json');
  await writeFile(`${prefix}-browser.json`, bytes);
  evidence.stats = JSON.parse(bytes.toString()).stats;

  const after = await fingerprint();
  evidence.changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    file => before[file] !== after[file],
  );

  if (evidence.changed.length) throw new Error('Sources changed during full regression');
  evidence.passed = true;
} catch (error) {
  console.error(error);
  process.exitCode = 1;

  try {
    const report = JSON.parse(await readFile('reports/browser-results.json', 'utf8'));

    if (Date.parse(report.stats.startTime) >= Date.parse(evidence.startedAt)) {
      evidence.stats = report.stats;
      await writeFile(`${prefix}-browser.json`, JSON.stringify(report));
    }
  } catch {}

  const after = await fingerprint();
  evidence.changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    file => before[file] !== after[file],
  );
} finally {
  evidence.finishedAt = new Date().toISOString();
  await writeFile(`${prefix}-validation.json`, JSON.stringify(evidence, null, 2) + '\n');
  await writeFile('reports/full-regression-active.json', JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence, null, 2));
}
