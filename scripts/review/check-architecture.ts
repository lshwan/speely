import { readdir, readFile } from 'node:fs/promises';
import { posix } from 'node:path';
import {
  architectureViolations,
  nativeSourceExtensions,
  typeScriptSourceExtensions,
  type SourceFile,
} from './architecture-rules';
import { baselineMode, enforceBaseline } from './violation-baseline';

/** Which files a walk collects, and the directory names it does not enter. */
type SourceTree = {
  directories: readonly string[];
  extensions: readonly string[];
  skipped: ReadonlySet<string>;
};

const typeScriptTree: SourceTree = {
  directories: ['app', 'server', 'domain', 'db', 'scripts', 'tests', 'experiments'],
  extensions: typeScriptSourceExtensions,
  skipped: new Set(['generated']),
};

const nativeTree: SourceTree = {
  directories: ['ios', 'android'],
  extensions: nativeSourceExtensions,
  skipped: new Set(['node_modules', 'Pods', 'build', '.gradle']),
};

async function sourcePaths(directory: string, tree: SourceTree): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async entry => {
      const path = posix.join(directory, entry.name);
      if (entry.isDirectory()) return tree.skipped.has(entry.name) ? [] : sourcePaths(path, tree);
      return tree.extensions.includes(posix.extname(entry.name)) ? [path] : [];
    }),
  );
  return nested.flat();
}

const paths = (
  await Promise.all(
    [typeScriptTree, nativeTree].flatMap(tree =>
      tree.directories.map(directory => sourcePaths(directory, tree)),
    ),
  )
)
  .flat()
  .sort();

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
