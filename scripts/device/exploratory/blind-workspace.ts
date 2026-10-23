import { access, chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, isAbsolute } from 'node:path';
import { blindBrief, type BriefOptions } from './blind-brief';

/** The only directory the blind agent works in, outside the repository. */
export type BlindWorkspace = {
  directory: string;
  briefPath: string;
  phonePath: string;
  findingsPath: string;
  fixturesDirectory: string;
  screensDirectory: string;
  socketPath: string;
};

export const phoneSocketName = '.phone.sock';

/** Files Claude Code loads from a working directory's ancestors; none may sit above the workspace. */
const ancestorAgentFiles = [
  'CLAUDE.md',
  'CLAUDE.local.md',
  '.claude',
  'AGENTS.md',
  '.git',
] as const;

// Self-contained on purpose: the agent can read it, so it names no harness path or module.
const phoneClientSource = `#!/usr/bin/env node
'use strict';
const net = require('node:net');
const path = require('node:path');
const socket = net.createConnection(path.join(__dirname, '${phoneSocketName}'));
let reply = '';
socket.setEncoding('utf8');
socket.on('connect', () => socket.write(JSON.stringify({ argv: process.argv.slice(2) }) + '\\n'));
socket.on('data', chunk => { reply += chunk; });
socket.on('error', () => { process.stderr.write('the phone is not available\\n'); process.exit(2); });
socket.on('end', () => {
  let answer;
  try { answer = JSON.parse(reply); } catch { process.stderr.write('the phone gave no answer\\n'); process.exit(2); }
  const stream = answer.outcome === 'done' ? process.stdout : process.stderr;
  stream.write('[step ' + answer.step + '] ' + answer.outcome + ': ' + answer.output + '\\n');
  process.exit(answer.outcome === 'done' ? 0 : 1);
});
`;

const initialFindings = '# Findings\n\n';

function isInside(child: string, parent: string): boolean {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    // Absent is the answer this check looks for.
    return false;
  }
}

/** Agent context files in the directory's ancestors, which Claude Code would read into the blind session. */
export async function ancestorContextFiles(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (let current = dirname(directory); ; current = dirname(current)) {
    for (const name of ancestorAgentFiles)
      if (await exists(join(current, name))) found.push(join(current, name));
    if (dirname(current) === current) return found;
  }
}

/** Refuses a workspace inside the repository, around it, or below a directory holding agent context. */
export async function assertBlindLocation(directory: string, repoRoot: string): Promise<void> {
  const workspace = await realpath(directory);
  const repository = await realpath(repoRoot);
  if (isInside(workspace, repository) || isInside(repository, workspace))
    throw new Error(`The blind workspace ${workspace} overlaps the repository ${repository}`);
  const context = await ancestorContextFiles(workspace);
  if (context.length > 0)
    throw new Error(`The blind workspace sits below agent context files: ${context.join(', ')}`);
}

export type BlindWorkspaceOptions = BriefOptions & {
  repoRoot: string;
  /** Where to create it; the OS temp directory unless a test passes another. */
  parentDirectory?: string;
};

/** A fresh directory holding only BRIEF.md, the phone command, the fixtures and FINDINGS.md. */
export async function createBlindWorkspace(
  options: BlindWorkspaceOptions,
): Promise<BlindWorkspace> {
  const parent = await realpath(options.parentDirectory ?? tmpdir());
  const directory = await mkdtemp(join(parent, 'speely-blind-'));
  try {
    await assertBlindLocation(directory, options.repoRoot);
    const workspace: BlindWorkspace = {
      directory,
      briefPath: join(directory, 'BRIEF.md'),
      phonePath: join(directory, 'phone'),
      findingsPath: join(directory, 'FINDINGS.md'),
      fixturesDirectory: join(directory, 'fixtures'),
      screensDirectory: join(directory, 'screens'),
      socketPath: join(directory, phoneSocketName),
    };
    await writeFile(workspace.briefPath, blindBrief(options));
    await writeFile(workspace.phonePath, phoneClientSource);
    // Read and execute only: an agent that could rewrite the phone command could run anything through it.
    await chmod(workspace.phonePath, 0o555);
    await writeFile(workspace.findingsPath, initialFindings);
    await mkdir(workspace.fixturesDirectory);
    await mkdir(workspace.screensDirectory);
    for (const fixture of options.fixtures)
      await writeFile(join(workspace.fixturesDirectory, fixture.name), fixture.bytes);
    return workspace;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function removeBlindWorkspace(workspace: BlindWorkspace): Promise<void> {
  await rm(workspace.directory, { recursive: true, force: true });
}
