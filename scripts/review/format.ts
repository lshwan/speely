import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
  groupByFormatter,
  pinnedRuffVersion,
  repositoryFormatTargets,
  type Formatter,
} from './format-targets';

type FormatMode = 'write' | 'check';

const ruffRequirementsFile = 'scripts/review/format-requirements.txt';

const formatToolsDirectory = '.cache/format-tools';

const defaultRuffBinary = `${formatToolsDirectory}/bin/ruff`;

const swiftFormatConfiguration =   ".swift-format";

// swift-format ships with Xcode, so the Xcode version pins its output.
const pinnedXcodeVersion = '16.2';

// Off macOS: the Swift 6.0.3 toolchain Xcode 16.2 ships, whose swift-format output is byte-identical.
const pinnedSwiftFormatImage =
  'swift:6.0.3-noble@sha256:646507d024af87c2539365aefdcf55ec045ea8b3dc53d05d468fe1908fe7f7c3';

type SwiftFormatCommand = { command: string; leadingArguments: readonly string[] };

function runCommand(command: string, commandArguments: readonly string[]): boolean {
  const run = spawnSync(command, commandArguments, { stdio: 'inherit' });
  if (run.error) throw run.error;
  return run.status === 0;
}

function commandOutput(command: string, commandArguments: readonly string[]): string {
  const run = spawnSync(command, commandArguments, { encoding: 'utf8' });
  if (run.error) throw run.error;
  if (run.status !== 0) {
    throw new Error(`${command} ${commandArguments.join(' ')} failed: ${run.stderr.trim()}`);
  }

  return run.stdout;
}

/** Tracked and new unignored files, minus the ones deleted from the working tree. */
function repositoryFiles(): string[] {
  const listed = commandOutput('git', [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
  ]);
  const present = listed.split('\0').filter(path => path !== '' && existsSync(path));
  return repositoryFormatTargets([...new Set(present)]);
}

async function runPrettier(mode: FormatMode, files: readonly string[]): Promise<boolean> {
  const modeFlag = mode === 'check' ? '--check' : '--write';
  return runCommand('npx', ['prettier', modeFlag, '--', ...files]);
}

async function requirePinnedRuff(ruffBinary: string): Promise<void> {
  const pinnedVersion = pinnedRuffVersion(await readFile(ruffRequirementsFile, 'utf8'));
  const installHint = `python3 -m venv ${formatToolsDirectory} && ${formatToolsDirectory}/bin/pip install -r ${ruffRequirementsFile}`;
  if (!existsSync(ruffBinary) && ruffBinary === defaultRuffBinary) {
    throw new Error(`ruff ${pinnedVersion} is not installed; run: ${installHint}`);
  }

  const installedVersion = commandOutput(ruffBinary, ['--version']).trim();
  if (installedVersion !== `ruff ${pinnedVersion}`) {
    throw new Error(
      `${ruffBinary} is ${installedVersion}, not ruff ${pinnedVersion}; run: ${installHint}`,
    );
  }
}

async function runRuff(mode: FormatMode, files: readonly string[]): Promise<boolean> {
  const ruffBinary = process.env.SPEELY_RUFF_BIN ?? defaultRuffBinary;
  await requirePinnedRuff(ruffBinary);
  const modeArguments = mode === 'check' ? ['--check'] : [];
  return runCommand(ruffBinary, ['format', ...modeArguments, '--', ...files]);
}

function requirePinnedXcode(): void {
  const xcodeVersion = commandOutput('xcodebuild', ['-version']).split('\n')[0];
  if (xcodeVersion !== `Xcode ${pinnedXcodeVersion}`) {
    throw new Error(
      `swift-format is pinned to Xcode ${pinnedXcodeVersion}, found ${xcodeVersion}.`,
    );
  }
}

/** Xcode's swift-format on macOS, elsewhere the pinned toolchain image's through Docker. */
function resolveSwiftFormat(): SwiftFormatCommand {
  if (process.platform === 'darwin') {
    requirePinnedXcode();
    return { command: 'xcrun', leadingArguments: ['swift-format'] };
  }

  const workingDirectory = process.cwd();
  const userArguments =
    process.getuid && process.getgid
      ? ['--user', `${String(process.getuid())}:${String(process.getgid())}`]
      : [];
  return {
    command: 'docker',
    leadingArguments: [
      'run',
      '--rm',
      '--network',
      'none',
      ...userArguments,
      '--volume',
      `${workingDirectory}:${workingDirectory}`,
      '--workdir',
      workingDirectory,
      pinnedSwiftFormatImage,
      'swift-format',
    ],
  };
}

async function swiftFileNeedsFormat(
  swiftFormat: SwiftFormatCommand,
  file: string,
): Promise<boolean> {
  const formatted = commandOutput(swiftFormat.command, [
    ...swiftFormat.leadingArguments,
    'format',
    '--configuration',
    swiftFormatConfiguration,
    file,
  ]);
  return formatted !== (await readFile(file, 'utf8'));
}

async function runSwiftFormat(mode: FormatMode, files: readonly string[]): Promise<boolean> {
  const swiftFormat = resolveSwiftFormat();
  if (mode === 'write') {
    return runCommand(swiftFormat.command, [
      ...swiftFormat.leadingArguments,
      'format',
      '--in-place',
      '--configuration',
      swiftFormatConfiguration,
      ...files,
    ]);
  }

  const unformattedFiles: string[] = [];
  for (const file of files) {
    if (await swiftFileNeedsFormat(swiftFormat, file)) unformattedFiles.push(file);
  }
  for (const file of unformattedFiles) {
    console.error(`[warn] ${file} is not formatted (swift-format)`);
  }
  return unformattedFiles.length === 0;
}

const formatterOrder: readonly Formatter[] = ['prettier', 'ruff', 'swift-format'];

const formatterRuns: Readonly<
  Record<Formatter, (mode: FormatMode, files: readonly string[]) => Promise<boolean>>
> = Object.freeze({
  prettier: runPrettier,
  ruff: runRuff,
  'swift-format': runSwiftFormat,
});

const commandLine = process.argv.slice(2);
const mode: FormatMode = commandLine.includes('--check') ? 'check' : 'write';
const requestedPaths = commandLine.filter(argument => argument !== '--check');
const paths = requestedPaths.length > 0 ? requestedPaths : repositoryFiles();

const missingPaths = paths.filter(path => !existsSync(path));
if (missingPaths.length > 0) throw new Error(`No such files: ${missingPaths.join(', ')}`);

const { filesByFormatter, unsupportedFiles } = groupByFormatter(paths);
if (unsupportedFiles.length > 0) {
  console.warn(`No formatter for these files, left as they are: ${unsupportedFiles.join(', ')}`);
}

const failedFormatters: Formatter[] = [];
for (const formatter of formatterOrder) {
  const files = filesByFormatter[formatter];
  if (files.length > 0 && !(await formatterRuns[formatter](mode, files))) {
    failedFormatters.push(formatter);
  }
}

if (failedFormatters.length > 0) {
  const remedy = mode === 'check' ? ' Run npm run format.' : '';
  console.error(`${failedFormatters.join(', ')} failed on the files above.${remedy}`);
}
process.exitCode = failedFormatters.length > 0 ? 1 : 0;
