import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { violationsFromOxlintReport } from '../../scripts/review/oxlint-report';

const repositoryRoot = join(import.meta.dirname, '..', '..');

const pluginConfig = {
  jsPlugins: ['layout-lint-plugin.mjs', 'module-state-lint-plugin.mjs'].map(name =>
    join(repositoryRoot, 'scripts', 'review', name),
  ),
  categories: { correctness: 'off' },
  rules: {
    'layout/one-statement-per-line': 'error',
    'layout/one-declaration-per-line': 'error',
    'module-state/no-module-let': 'error',
  },
};

async function runOxlint(argumentList: readonly string[]): Promise<string> {
  try {
    return (
      await promisify(execFile)(
        join(repositoryRoot, 'node_modules', '.bin', 'oxlint'),
        argumentList,
      )
    ).stdout;
  } catch (error) {
    if (error instanceof Error && 'stdout' in error && typeof error.stdout === 'string')
      return error.stdout;
    throw error;
  }
}

async function pluginFindings(source: string): Promise<string[]> {
  const workDirectory = await mkdtemp(join(tmpdir(), 'lint-plugins-'));
  try {
    const configPath = join(workDirectory, 'oxlintrc.json');
    const sourcePath = join(workDirectory, 'sample.ts');
    await writeFile(configPath, JSON.stringify(pluginConfig));
    await writeFile(sourcePath, source);
    const output = await runOxlint(['-c', configPath, '--format', 'json', sourcePath]);
    return violationsFromOxlintReport(output)
      .map(violation => `${violation.line} ${violation.rule}`)
      .sort();
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

it('flags statements and declarations that share a line', async () => {
  const source = [
    'const first=1;const second=2;',
    'const third=3,fourth=4;',
    'function run(){if(first)return;console.log(second);}',
    'switch(third){case 3:console.log(1);break;}',
  ].join('\n');
  expect(await pluginFindings(source)).toEqual([
    '1 layout(one-statement-per-line)',
    '2 layout(one-declaration-per-line)',
    '3 layout(one-statement-per-line)',
    '4 layout(one-statement-per-line)',
  ]);
});

it('accepts one statement per line, a lone statement in a short block, and for-loop counters', async () => {
  const source = [
    'const first=1;',
    'const {second,third}={second:2,third:3};',
    'function run(){',
    '  if(!first)return;',
    '  for(let i=0,j=1;i<j;i++)console.log(i);',
    '}',
    'const double=(value:number)=>{return value*2;};',
  ].join('\n');
  expect(await pluginFindings(source)).toEqual([]);
});

it('counts every module-level let, however the declarations are laid out', async () => {
  const source = [
    'let first=1,second=2;',
    'const kept=0;let third=3;',
    'export let fourth=4;',
    'function run(){',
    '  let local=0;',
    '  return local;',
    '}',
  ].join('\n');
  expect(
    (await pluginFindings(source)).filter(finding => finding.includes('module-state')),
  ).toEqual([
    '1 module-state(no-module-let)',
    '1 module-state(no-module-let)',
    '2 module-state(no-module-let)',
    '3 module-state(no-module-let)',
  ]);
});
