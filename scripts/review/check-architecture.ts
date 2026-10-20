import { readdir, readFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { architectureViolations, type SourceFile } from './architecture-rules';
import { baselineMode, enforceBaseline } from './violation-baseline';

const checkedDirectories = ['app', 'server', 'domain', 'db', 'scripts', 'tests', 'experiments'];

const sourceFile = /\.(ts|tsx|mts|js|mjs)$/;

async function sourcePaths(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async entry => {
      const path = posix.join(directory, entry.name);
      if (entry.isDirectory()) return entry.name === 'generated' ? [] : sourcePaths(path);
      return sourceFile.test(entry.name) ? [path] : [];
    }),
  );
  return nested.flat();
}

const paths = (await Promise.all(checkedDirectories.map(sourcePaths))).flat().sort();

const files: SourceFile[] = await Promise.all(
  paths.map(async path => ({ path, source: await readFile(path, 'utf8') })),
);

const passed = await enforceBaseline({
  checkName: 'check:architecture',
  baselinePath: 'scripts/review/architecture-baseline.json',
  violations: architectureViolations(files),
  mode: baselineMode(process.argv.slice(2)),
});
process.exitCode = passed ? 0 : 1;
