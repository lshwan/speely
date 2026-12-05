import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { isAbsolute, relative, delimiter } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { judgeBlindness, type BlindnessExpectation, type BlindnessVerdict } from './blindness';
import type { BlindWorkspace } from './blind-workspace';

/** The built-in tools the blind agent gets: Bash (only for ./phone, by permission) and file tools confined to the workspace. */
export const blindAgentTools: ReadonlySet<string> = new Set([
  'Bash',
  'Read',
  'Write',
  'Edit',
  'Glob',
  'Grep',
]);

/** Host variables the claude CLI needs; everything else, provider keys and production settings included, stays behind. */
const passedVariables = [
  'PATH',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'TERM',
  'TMPDIR',
] as const;

const authVariables = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'] as const;

const blindPrompt =
  'You are testing a phone app. Read BRIEF.md in this folder first, then follow it until your budget runs out.';

export type AgentLaunchPlan = {
  command: string;
  args: ReadonlyArray<string>;
  env: Readonly<Record<string, string>>;
  cwd: string;
};

export type AgentLaunchOptions = {
  workspace: BlindWorkspace;
  model: string;
  /** A fresh home outside the workspace and repository: no user CLAUDE.md, memory, plugins or settings live there. */
  agentHome: string;
  settingsPath: string;
  repoRoot: string;
  hostEnvironment: Readonly<Record<string, string | undefined>>;
  /** The CLI stops the agent once its API calls have cost this much. */
  maxBudgetUsd: number;
};

function isInside(child: string, parent: string): boolean {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
}

/** What to do when the host has no login the agent can use. */
export const agentLoginHint =
  'The blind agent runs with a fresh home, so it cannot read your keychain login: export CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) or ANTHROPIC_API_KEY';

/** Whether the host environment holds a login the agent can use from its fresh home. */
export function hasAgentLogin(
  hostEnvironment: Readonly<Record<string, string | undefined>>,
): boolean {
  return authVariables.some(name => Boolean(hostEnvironment[name]));
}

/** The environment the agent runs with: a minimal allow-list, a PATH without the repository's tools, and a fresh home. */
export function agentEnvironment(
  options: Pick<AgentLaunchOptions, 'agentHome' | 'repoRoot' | 'hostEnvironment'>,
): Record<string, string> {
  const { agentHome, repoRoot, hostEnvironment } = options;
  if (!hasAgentLogin(hostEnvironment)) throw new Error(agentLoginHint);
  const auth = authVariables.flatMap(name => {
    const value = hostEnvironment[name];
    return value ? [[name, value] as const] : [];
  });
  const passed = passedVariables.flatMap(name => {
    const value = hostEnvironment[name];
    return value ? [[name, value] as const] : [];
  });
  const environment: Record<string, string> = {
    ...Object.fromEntries(passed),
    ...Object.fromEntries(auth),
    HOME: agentHome,
    CLAUDE_CONFIG_DIR: `${agentHome}/.claude`,
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
  environment.PATH = (environment.PATH ?? '')
    .split(delimiter)
    .filter(entry => entry !== '' && isAbsolute(entry) && !isInside(entry, repoRoot))
    .join(delimiter);
  return environment;
}

/**
 * Every plugin built into the claude CLI, which loads some even from a fresh home and no launch flag turns off
 * (`--safe-mode` keeps them); agents-md reads instruction files. The blindness check refuses any a newer CLI adds.
 */
const builtInPlugins: ReadonlyArray<string> = Object.freeze([
  'cc-plugin-agents-md@builtin',
  'cc-plugin-claude-test@builtin',
  'cc-plugin-diff@builtin',
  'cc-plugin-easel@builtin',
  'cc-plugin-example-prompts@builtin',
  'cc-plugin-hipaa-default@builtin',
  'cc-plugin-keep-awake@builtin',
  'cc-plugin-mermaid@builtin',
  'cc-plugin-mods-guide@builtin',
  'cc-plugin-plugin-authoring@builtin',
  'cc-plugin-privacy@builtin',
  'cc-plugin-promos@builtin',
  'cc-plugin-responsive-mode@builtin',
  'cc-plugin-sec-default@builtin',
  'cc-plugin-telemetry@builtin',
  'cc-plugin-terminal-progress@builtin',
  'cc-plugin-tips@builtin',
  'cc-plugin-title-mark@builtin',
  'cc-plugin-verbs@builtin',
  'cc-plugin-you-should-know@builtin',
]);

/** Claude Code settings for the session: the phone command and the workspace's files, nothing else. */
export function agentSettings(workspace: BlindWorkspace): Record<string, unknown> {
  const root = `/${workspace.directory}`;
  return {
    // `enabledPlugins` takes exact ids only; a `*@builtin` wildcard is ignored.
    enabledPlugins: Object.fromEntries(builtInPlugins.map(plugin => [plugin, false])),
    permissions: {
      defaultMode: 'dontAsk',
      allow: [
        'Bash(./phone)',
        'Bash(./phone *)',
        `Read(${root}/**)`,
        `Glob(${root}/**)`,
        `Grep(${root}/**)`,
        `Write(${root}/FINDINGS.md)`,
        `Edit(${root}/FINDINGS.md)`,
        `Write(${root}/notes/**)`,
        `Edit(${root}/notes/**)`,
      ],
      deny: ['WebFetch', 'WebSearch', `Write(${root}/phone)`, `Edit(${root}/phone)`],
    },
  };
}

/** The claude command line: non-interactive, restricted, the harness's settings only, the transcript as stream-json. */
export function planAgentLaunch(options: AgentLaunchOptions): AgentLaunchPlan {
  return {
    command: 'claude',
    args: [
      '-p',
      blindPrompt,
      '--output-format',
      'stream-json',
      '--verbose',
      '--model',
      options.model,
      '--max-budget-usd',
      String(options.maxBudgetUsd),
      '--restricted',
      '--tools',
      [...blindAgentTools].join(','),
      '--permission-mode',
      'dontAsk',
      '--settings',
      options.settingsPath,
      '--setting-sources',
      'project',
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--no-chrome',
      '--no-session-persistence',
    ],
    env: agentEnvironment(options),
    cwd: options.workspace.directory,
  };
}

/** What the agent's API calls cost, as its closing result event reports; absent when it was stopped before one. */
type ReportedCost = { costUsd?: number };

export type AgentOutcome =
  | ({ type: 'finished'; turns: number } & ReportedCost)
  | ({ type: 'exited-with-error'; exitCode: number | null; turns: number } & ReportedCost)
  | ({
      type: 'stopped';
      reason: 'budget-minutes' | 'budget-turns' | 'budget-usd' | 'aborted';
      turns: number;
    } & ReportedCost)
  | { type: 'not-blind'; problems: ReadonlyArray<string> }
  | { type: 'failed-to-start'; message: string };

export type AgentRunOptions = {
  plan: AgentLaunchPlan;
  transcriptPath: string;
  stderrPath: string;
  expectation: BlindnessExpectation;
  /** Called with the verdict on the init event; the session opens the phone only for a blind one. */
  onVerdict: (verdict: BlindnessVerdict) => Promise<void>;
  budgetMs: number;
  maxTurns: number;
  signal: AbortSignal;
};

const agentStopGraceMs = 10000;

type StopReason = Extract<AgentOutcome, { type: 'stopped' }>['reason'] | 'not-blind';

// The CLI's closing event; `error_max_budget_usd` means it stopped itself at --max-budget-usd.
const resultEventSchema = z.looseObject({
  type: z.literal('result'),
  subtype: z.string().optional(),
  total_cost_usd: z.number().nonnegative().optional(),
});

const budgetSpentSubtype = 'error_max_budget_usd';

/** Runs the agent to its end or its budget, saving every stream-json line as the transcript. */
export async function runBlindAgent(options: AgentRunOptions): Promise<AgentOutcome> {
  const { plan, expectation, onVerdict, budgetMs, maxTurns, signal } = options;
  // An 'abort' listener never fires for a signal that is already aborted.
  if (signal.aborted) return { type: 'stopped', reason: 'aborted', turns: 0 };
  const transcript = createWriteStream(options.transcriptPath);
  const stderr = createWriteStream(options.stderrPath);
  // Listened for from the start: an event that already fired never resolves a later once().
  const written = Promise.all([once(transcript, 'close'), once(stderr, 'close')]);
  const agent = spawn(plan.command, plan.args, {
    cwd: plan.cwd,
    env: plan.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  agent.stderr.pipe(stderr);
  // A spawn failure (no claude on PATH) arrives as 'error'; unhandled, it would end the harness before teardown.
  const exited = new Promise<{ exitCode: number | null; spawnError?: string }>(resolve => {
    agent.once('error', error => resolve({ exitCode: null, spawnError: error.message }));
    agent.once('close', code => resolve({ exitCode: code }));
  });
  const state: {
    turns: number;
    stopReason?: StopReason;
    problems: ReadonlyArray<string>;
    sawInit: boolean;
    costUsd?: number;
    spentBudget: boolean;
  } = {
    turns: 0,
    problems: [],
    sawInit: false,
    spentBudget: false,
  };

  const stop = (reason: StopReason) => {
    state.stopReason ??= reason;
    agent.kill('SIGTERM');
    setTimeout(() => agent.kill('SIGKILL'), agentStopGraceMs).unref();
  };
  const budgetTimer = setTimeout(() => stop('budget-minutes'), budgetMs);
  const handleAbort = () => stop('aborted');
  signal.addEventListener('abort', handleAbort, { once: true });

  try {
    for await (const line of createInterface({ input: agent.stdout })) {
      transcript.write(`${line}\n`);
      let event: unknown;
      try {
        event = JSON.parse(line);
      } catch {
        // A non-JSON line is kept in the transcript; it carries no event.
        continue;
      }
      if (!state.sawInit) {
        state.sawInit = true;
        const verdict = judgeBlindness(event, expectation);
        await onVerdict(verdict);
        if (verdict.type === 'not-blind') {
          state.problems = verdict.problems;
          stop('not-blind');
        }
        continue;
      }
      const result = resultEventSchema.safeParse(event);
      if (result.success) {
        state.costUsd = result.data.total_cost_usd;
        state.spentBudget = result.data.subtype === budgetSpentSubtype;
        continue;
      }
      if (
        typeof event === 'object' &&
        event !== null &&
        'type' in event &&
        event.type === 'assistant'
      ) {
        state.turns += 1;
        if (state.turns > maxTurns) stop('budget-turns');
      }
    }
    const { exitCode, spawnError } = await exited;
    if (spawnError !== undefined) return { type: 'failed-to-start', message: spawnError };
    if (state.stopReason === 'not-blind') return { type: 'not-blind', problems: state.problems };
    const { turns, costUsd } = state;
    if (state.stopReason !== undefined)
      return { type: 'stopped', reason: state.stopReason, turns, costUsd };
    if (!state.sawInit)
      return { type: 'not-blind', problems: ['the agent exited before its init event'] };
    if (state.spentBudget) return { type: 'stopped', reason: 'budget-usd', turns, costUsd };
    if (exitCode !== 0) return { type: 'exited-with-error', exitCode, turns, costUsd };
    return { type: 'finished', turns, costUsd };
  } finally {
    clearTimeout(budgetTimer);
    signal.removeEventListener('abort', handleAbort);
    if (agent.exitCode === null && agent.signalCode === null) agent.kill('SIGKILL');
    // After 'close' (or a spawn failure, which destroys the pipe without ending it) nothing more is written.
    await exited;
    transcript.end();
    if (!stderr.writableEnded) stderr.end();
    await written;
  }
}
