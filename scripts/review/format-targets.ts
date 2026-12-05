import { posix } from 'node:path';

export type Formatter = 'prettier' | 'ruff' | 'swift-format';

export type FormatTargets = {
  filesByFormatter: Readonly<Record<Formatter, readonly string[]>>;
  unsupportedFiles: readonly string[];
};

const formatterByExtension: Readonly<Record<string, Formatter>> = Object.freeze({
  '.ts': 'prettier',
  '.tsx': 'prettier',
  '.mts': 'prettier',
  '.js': 'prettier',
  '.mjs': 'prettier',
  '.cjs': 'prettier',
  '.py': 'ruff',
  '.swift': 'swift-format',
});

// Written by the trail installer or vendored verbatim from upstream; they are not this repo's code.
const foreignDirectories: readonly string[] = Object.freeze([
  '.trail/',
  '.claude/skills/impeccable/detector/',
]);

const ruffPin = /^ruff==(\S+)$/;

export function groupByFormatter(paths: readonly string[]): FormatTargets {
  const filesByFormatter: Record<Formatter, string[]> = {
    prettier: [],
    ruff: [],
    'swift-format': [],
  };
  const unsupportedFiles: string[] = [];

  for (const path of paths) {
    const formatter = formatterByExtension[posix.extname(path)];
    if (formatter) filesByFormatter[formatter].push(path);
    else unsupportedFiles.push(path);
  }

  return { filesByFormatter, unsupportedFiles };
}

/** Picks the files a formatter owns out of the repository's file list. */
export function repositoryFormatTargets(repositoryFiles: readonly string[]): string[] {
  return repositoryFiles.filter(
    path =>
      formatterByExtension[posix.extname(path)] !== undefined &&
      !foreignDirectories.some(directory => path.startsWith(directory)),
  );
}

export function pinnedRuffVersion(requirements: string): string {
  const versions = requirements
    .split('\n')
    .map(line => ruffPin.exec(line.trim())?.[1])
    .filter(version => version !== undefined);
  if (versions.length !== 1) {
    throw new Error(`Expected exactly one ruff==<version> pin, found ${versions.length}.`);
  }

  return versions[0];
}
