import { posix } from 'node:path';
import { z } from 'zod';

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

const formattedPathsSchema = z.array(z.string().min(1));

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

/** Parses the formatted-paths list, rejecting duplicates so a rename cannot leave a stale twin. */
export function parseFormattedPaths(json: string): string[] {
  const paths = formattedPathsSchema.parse(JSON.parse(json));
  const duplicates = paths.filter((path, index) => paths.indexOf(path) !== index);
  if (duplicates.length > 0) {
    throw new Error(`Formatted paths list names these more than once: ${duplicates.join(', ')}`);
  }

  return paths;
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
