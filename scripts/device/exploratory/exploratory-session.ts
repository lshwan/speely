import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { seoulDate } from '../../../domain/ledger';
import { screenDisplayId } from '../android/physical-device';
import { createAdbPhoneDriver, type ClipboardOutcome } from './adb-phone-driver';
import {
  admitPhone,
  launchSpeely,
  offlineFirstLaunch,
  phoneFixtureLabel,
  type PhoneFacts,
  type PhoneRoute,
  type SessionAdb,
} from './android-phone-setup';
import {
  agentSettings,
  blindAgentTools,
  planAgentLaunch,
  runBlindAgent,
  type AgentOutcome,
} from './agent-launch';
import type { BriefAccounts } from './blind-brief';
import type { BlindnessVerdict } from './blindness';
import { createBlindWorkspace, removeBlindWorkspace, type BlindWorkspace } from './blind-workspace';
import { isReleaseBlockingHit, type OracleHit } from './log-oracles';
import { startPhoneDaemon, type PhoneDaemon, type PhoneDriver } from './phone-daemon';
import { parseFindings, sessionSummary, type RecordingChunk } from './session-report';
import {
  dryRunBriefAccounts,
  prepareStagingAccounts,
  startLocalTarget,
  startStagingTarget,
  type SessionTarget,
  type StagingAccounts,
  type TargetOracles,
} from './session-targets';
import { untriagedRecord, writeTriage } from './session-triage';
import {
  isolateOwnerData,
  pushSessionFiles,
  recordPhoneBeforeSession,
  redirectPhoneToSession,
  settlePhoneRestore,
  type PhoneSetupProgress,
} from './phone-restore';
import { sessionKeyboardPackage } from './session-keyboard';
import { createTeardown, type Teardown } from './session-teardown';
import {
  hitFileSink,
  startCaptureWatch,
  startLogcatWatch,
  startProductionWatch,
  startScreenRecording,
} from './session-watches';
import { syntheticFixtures, type FixtureFile } from './synthetic-fixtures';

const execFileAsync = promisify(execFile);

export type SessionMode =
  | { type: 'dry-run' }
  | { type: 'phone'; adbPath: string; requestedSerial: string | undefined; model: string };

export type SessionOptions = {
  repoRoot: string;
  mode: SessionMode;
  target: SessionTarget;
  budgetMinutes: number;
  maxTurns: number;
  /** The agent's spend cap, passed to the claude CLI. */
  maxBudgetUsd: number;
  /** Aborted on SIGINT/SIGTERM; teardown still runs. */
  signal: AbortSignal;
  hostEnvironment: Readonly<Record<string, string | undefined>>;
};

export type SessionResult = {
  reportDirectory: string;
  summaryPath: string;
  passed: boolean;
  findingCount: number;
  oracleHitCount: number;
  /** What the agent reported its API calls cost; undefined when it was stopped before it reported. */
  agentCostUsd: number | undefined;
};

/** The harness's exit code for a session: non-zero unless it passed. */
export function sessionExitCode(result: SessionResult): number {
  return result.passed ? 0 : 1;
}

type SessionPaths = { sessionId: string; reportDirectory: string; dataDirectory: string };

/** Evidence files every session writes, relative to its report directory. */
const evidenceFiles = Object.freeze({
  actionLog: 'action-log.jsonl',
  transcript: 'agent-transcript.jsonl',
  agentStderr: 'agent-stderr.log',
  blindness: 'blindness.json',
  findings: 'FINDINGS.md',
  screens: 'screens/',
  recordings: 'recordings/',
  serverLog: 'server.log',
  oracleHits: 'oracle-hits.jsonl',
  productionWatch: 'production-watch.jsonl',
  stagingWatch: 'staging-watch.jsonl',
  triage: 'triage.json',
  logcatEvents: 'logcat-speely-events.txt',
  logcatCrash: 'logcat-speely-crash.txt',
  logcatEventsStderr: 'logcat-speely-events.stderr.txt',
  logcatCrashStderr: 'logcat-speely-crash.stderr.txt',
  agentPlan: 'agent-plan.json',
});

/** Hits that mean an oracle stopped seeing or the session lost its server: the window cannot count as clean. */
const sessionFailingHitKinds: ReadonlySet<string> = new Set(['watch-failed', 'server-exited']);

async function createSessionPaths(
  repoRoot: string,
  { mode, target }: { mode: SessionMode; target: SessionTarget },
  startedAt: Date,
): Promise<SessionPaths> {
  const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
  const run =
    mode.type === 'dry-run'
      ? 'dry-run'
      : `${mode.requestedSerial ?? 'phone'}-${mode.model.replace(/[^\w.-]/g, '-')}`;
  const sessionId = `${stamp}-${target.type}-${run}`;
  const reportDirectory = join(repoRoot, 'reports/exploratory', sessionId);
  const dataDirectory = join(repoRoot, '.cache/exploratory', sessionId);
  await mkdir(join(repoRoot, 'reports/exploratory'), { recursive: true });
  // Never written twice: a stale file would read as this session's evidence.
  await mkdir(reportDirectory);
  await mkdir(join(reportDirectory, 'recordings'));
  await mkdir(dataDirectory, { recursive: true });
  return { sessionId, reportDirectory, dataDirectory };
}

/** Stands in for the phone in a dry run: every action is logged and answered, none is sent anywhere. */
const dryRunDriver: PhoneDriver = {
  screenFacts: async () => ({
    foregroundPackage: 'app.speely.diary',
    heightPx: 2400,
    blockingWindows: [],
  }),
  perform: async request => `dry run: ${request.action} not sent to a phone`,
  readSpeelyFields: async () => ({ type: 'read', texts: [] }),
  clearSpeelyField: async () => undefined,
};

function scrubber(paths: ReadonlyArray<string>): (message: string) => string {
  return message =>
    paths.reduce((scrubbed, path) => scrubbed.replaceAll(path, '<harness>'), message);
}

type PhoneSetup = {
  adb: SessionAdb;
  facts: PhoneFacts;
  keyboardPackage: string;
  recordings: () => ReadonlyArray<RecordingChunk>;
};

async function setUpPhone(options: {
  mode: Extract<SessionMode, { type: 'phone' }>;
  teardown: Teardown;
  reportDirectory: string;
  route: PhoneRoute;
  sink: ReturnType<typeof hitFileSink>;
  /** Stops the session: a phone request reached production, or capture was switched on. */
  onStop: (reason: string) => void;
  /** Called just before the first change to the phone; a refusal before it leaves nothing to restore. */
  onFirstPhoneChange: () => void;
}): Promise<PhoneSetup> {
  const { mode, teardown, reportDirectory, route, sink } = options;
  const adb = await admitPhone({
    adbPath: mode.adbPath,
    requestedSerial: mode.requestedSerial,
    route,
  });
  // Before the first change: a harness killed mid-session leaves the plan for `restore-phone.ts`.
  const { facts, keyboard, apiRoute } = await recordPhoneBeforeSession({
    adb,
    reportDirectory,
    route,
  });
  const sinceMs = Date.now();
  const production = startProductionWatch({
    phoneModel: facts.model,
    sinceMs,
    logPath: join(reportDirectory, evidenceFiles.productionWatch),
    sink,
    onPhoneRequest: () => options.onStop('a phone request reached production'),
  });
  teardown.defer('production log watch', production.stop);
  // Before the first phone action: a stale production build would show up here, and stop the session.
  if ((await production.poll()) === 'failed')
    throw new Error(
      'The production log watch cannot read Cloud Logging; check `gcloud auth` first',
    );
  options.onFirstPhoneChange();
  if (route.type === 'adb-reverse' && apiRoute.type === 'adb-reverse')
    await redirectPhoneToSession({
      adb,
      teardown,
      serverPort: route.serverPort,
      reverseTargetBefore: apiRoute.targetBefore,
    });
  // Only a phone that was pointed somewhere can have requests still on their way into Cloud Logging.
  teardown.defer('late log entries', async () => {
    process.stderr.write('Reading the logs for a few more minutes, for late entries…\n');
    await production.settle();
  });
  await isolateOwnerData({ adb, teardown, facts, keyboard });
  const capture = startCaptureWatch({
    adb,
    sink,
    onCaptureOn: () => options.onStop('capture was switched on'),
  });
  teardown.defer('capture watch', capture.stop);
  const logcat = startLogcatWatch({
    adb,
    speelyUid: facts.speelyUid,
    sinceMs,
    files: {
      events: join(reportDirectory, evidenceFiles.logcatEvents),
      crash: join(reportDirectory, evidenceFiles.logcatCrash),
      eventsStderr: join(reportDirectory, evidenceFiles.logcatEventsStderr),
      crashStderr: join(reportDirectory, evidenceFiles.logcatCrashStderr),
    },
    sink,
  });
  teardown.defer('logcat watch', logcat.stop);
  const displayId = screenDisplayId((await adb.run('shell', 'dumpsys', 'display')).stdout);
  const recording = startScreenRecording({
    adb,
    directory: join(reportDirectory, 'recordings'),
    displayArguments: displayId === undefined ? [] : ['--display-id', displayId],
  });
  teardown.defer('screen recording', recording.stop);
  return {
    adb,
    facts,
    keyboardPackage: sessionKeyboardPackage(keyboard),
    recordings: recording.chunks,
  };
}

async function adbDriver({
  phone,
  workspace,
  teardown,
  route,
  fixtures,
}: {
  phone: PhoneSetup;
  workspace: BlindWorkspace;
  teardown: Teardown;
  route: PhoneRoute;
  fixtures: ReadonlyArray<FixtureFile>;
}): Promise<{ driver: PhoneDriver; clipboard: ClipboardOutcome }> {
  const driver = await createAdbPhoneDriver({
    adb: phone.adb,
    facts: phone.facts,
    screensDirectory: workspace.screensDirectory,
    route,
    keyboardPackage: phone.keyboardPackage,
    fixtureNames: new Set(fixtures.map(fixture => fixture.name)),
  });
  teardown.defer('phone driver', driver.close);
  return { driver, clipboard: await driver.overwriteClipboard() };
}

async function runDryRunProbe(workspace: BlindWorkspace): Promise<string> {
  const { stdout } = await execFileAsync(process.execPath, [workspace.phonePath, 'wait', '1'], {
    cwd: workspace.directory,
  });
  return stdout.trim();
}

async function keepEvidence(workspace: BlindWorkspace, reportDirectory: string): Promise<void> {
  await cp(workspace.findingsPath, join(reportDirectory, evidenceFiles.findings));
  await cp(workspace.screensDirectory, join(reportDirectory, 'screens'), { recursive: true });
  const notes = join(workspace.directory, 'notes');
  // The agent creates notes/ only when it wants them.
  if (existsSync(notes)) await cp(notes, join(reportDirectory, 'notes'), { recursive: true });
}

type AgentPhase = {
  outcome: AgentOutcome | { type: 'dry-run'; probe: string };
  verdict?: BlindnessVerdict;
};

async function runAgentPhase(options: {
  mode: SessionMode;
  workspace: BlindWorkspace;
  daemon: PhoneDaemon;
  paths: SessionPaths;
  repoRoot: string;
  teardown: Teardown;
  budgetMinutes: number;
  maxTurns: number;
  maxBudgetUsd: number;
  signal: AbortSignal;
  hostEnvironment: SessionOptions['hostEnvironment'];
}): Promise<AgentPhase> {
  const { mode, workspace, daemon, paths, repoRoot, teardown } = options;
  const agentHome = await mkdtemp(join(await realpath(tmpdir()), 'speely-blind-home-'));
  teardown.defer('agent home', () => rm(agentHome, { recursive: true, force: true }));
  await mkdir(join(agentHome, '.claude'));
  const settingsPath = join(agentHome, 'harness-settings.json');
  await writeFile(settingsPath, JSON.stringify(agentSettings(workspace), null, 2));
  const model = mode.type === 'phone' ? mode.model : 'dry-run';

  if (mode.type === 'dry-run') {
    const plan = planAgentLaunch({
      workspace,
      model,
      agentHome,
      settingsPath,
      repoRoot,
      hostEnvironment: { ...options.hostEnvironment, CLAUDE_CODE_OAUTH_TOKEN: 'dry-run' },
      maxBudgetUsd: options.maxBudgetUsd,
    });
    await writeFile(
      join(paths.reportDirectory, evidenceFiles.agentPlan),
      JSON.stringify(
        { args: plan.args, envKeys: Object.keys(plan.env).sort(), cwd: plan.cwd },
        null,
        2,
      ),
    );
    daemon.open();
    return { outcome: { type: 'dry-run', probe: await runDryRunProbe(workspace) } };
  }

  const plan = planAgentLaunch({
    workspace,
    model,
    agentHome,
    settingsPath,
    repoRoot,
    hostEnvironment: options.hostEnvironment,
    maxBudgetUsd: options.maxBudgetUsd,
  });
  await writeFile(
    join(paths.reportDirectory, evidenceFiles.agentPlan),
    JSON.stringify(
      { args: plan.args, envKeys: Object.keys(plan.env).sort(), cwd: plan.cwd },
      null,
      2,
    ),
  );
  const verdictHolder: { verdict?: BlindnessVerdict } = {};
  const outcome = await runBlindAgent({
    plan,
    transcriptPath: join(paths.reportDirectory, evidenceFiles.transcript),
    stderrPath: join(paths.reportDirectory, evidenceFiles.agentStderr),
    expectation: {
      workspaceDirectory: workspace.directory,
      allowedTools: blindAgentTools,
      forbiddenPaths: [repoRoot, join(homedir(), '.claude')],
    },
    onVerdict: async verdict => {
      verdictHolder.verdict = verdict;
      await writeFile(
        join(paths.reportDirectory, evidenceFiles.blindness),
        JSON.stringify(verdict, null, 2),
      );
      // The phone opens only for a session proved blind; a failed check never reaches a phone action.
      if (verdict.type === 'blind') daemon.open();
      else daemon.close('the session failed its blindness check');
    },
    budgetMs: options.budgetMinutes * 60 * 1000,
    maxTurns: options.maxTurns,
    signal: options.signal,
  });
  return { outcome, verdict: verdictHolder.verdict };
}

/** Starts the session's server side: the temporary server and its oracles, or staging's log watch. */
async function startTarget(options: {
  target: SessionTarget;
  repoRoot: string;
  paths: SessionPaths;
  teardown: Teardown;
  sink: ReturnType<typeof hitFileSink>;
  sinceMs: number;
  onStop: (reason: string) => void;
}): Promise<TargetOracles> {
  const { target, paths, teardown, sink } = options;
  switch (target.type) {
    case 'local':
      return startLocalTarget({
        target,
        repoRoot: options.repoRoot,
        dataDirectory: paths.dataDirectory,
        serverLogPath: join(paths.reportDirectory, evidenceFiles.serverLog),
        teardown,
        sink,
        onUnexpectedExit: description => {
          // The hit is collected before its file write, so a failed write still fails the session.
          void sink([
            { source: 'server', kind: 'server-exited', timeMs: Date.now(), detail: description },
          ]).catch(() => undefined);
          options.onStop('the session server exited');
        },
      });
    case 'staging':
      return startStagingTarget({
        target,
        sinceMs: options.sinceMs,
        watchLogPath: join(paths.reportDirectory, evidenceFiles.stagingWatch),
        teardown,
        sink,
      });
    default: {
      const unhandled: never = target;
      return unhandled;
    }
  }
}

/** The accounts the brief hands the agent; on staging they are registered here, and removed at teardown. */
async function sessionAccounts(options: {
  target: SessionTarget;
  mode: SessionMode;
  teardown: Teardown;
  sink: ReturnType<typeof hitFileSink>;
  settleTargetLogs: () => Promise<void>;
}): Promise<{ brief: BriefAccounts; staging?: StagingAccounts }> {
  const { target, mode } = options;
  if (target.type === 'local') return { brief: { type: 'sign-up-freely' } };
  if (mode.type === 'dry-run') return { brief: dryRunBriefAccounts };
  const staging = await prepareStagingAccounts({
    target,
    settleLogs: options.settleTargetLogs,
    teardown: options.teardown,
    sink: options.sink,
  });
  return { brief: staging.brief, staging };
}

type SessionRecord = {
  daemon?: PhoneDaemon;
  phone?: PhoneSetup;
  workspace?: BlindWorkspace;
  phase?: AgentPhase;
  clipboard?: ClipboardOutcome;
  staging?: StagingAccounts;
  error?: string;
  phoneSetup: PhoneSetupProgress;
};

function agentCostOf(outcome: AgentPhase['outcome'] | undefined): number | undefined {
  if (outcome === undefined) return undefined;
  return 'costUsd' in outcome ? outcome.costUsd : undefined;
}

/** One exploratory session end to end: set up, run the blind agent, record, and always tear down. */
export async function runExploratorySession(options: SessionOptions): Promise<SessionResult> {
  const { repoRoot, mode, target } = options;
  const startedAt = new Date();
  const paths = await createSessionPaths(repoRoot, { mode, target }, startedAt);
  const teardown = createTeardown();
  const hits: OracleHit[] = [];
  const sink = hitFileSink(join(paths.reportDirectory, evidenceFiles.oracleHits), hits);
  const stopping = new AbortController();
  const stopReasons: string[] = [];
  const record: SessionRecord = { phoneSetup: 'unchanged' };
  const stopSession = (reason: string) => {
    stopReasons.push(reason);
    stopping.abort();
    record.daemon?.close(reason);
  };
  const handleAbort = () => stopSession('interrupted');
  options.signal.addEventListener('abort', handleAbort, { once: true });

  try {
    if (options.signal.aborted) throw new Error('interrupted before setup');
    const oracles = await startTarget({
      target,
      repoRoot,
      paths,
      teardown,
      sink,
      sinceMs: startedAt.getTime(),
      onStop: stopSession,
    });

    // Registered before the phone is touched, so teardown puts the phone back before the slow account removal.
    const accounts = await sessionAccounts({
      target,
      mode,
      teardown,
      sink,
      settleTargetLogs: oracles.settleLogs,
    });
    record.staging = accounts.staging;
    // Registration can wait minutes for mail; a stop meanwhile must leave the phone untouched.
    if (stopping.signal.aborted) throw new Error(stopReasons.join('; '));

    if (mode.type === 'phone')
      record.phone = await setUpPhone({
        mode,
        teardown,
        reportDirectory: paths.reportDirectory,
        route: oracles.route,
        sink,
        onStop: stopSession,
        onFirstPhoneChange: () => {
          record.phoneSetup = 'changing';
        },
      });

    const fixtures = syntheticFixtures(seoulDate(startedAt));
    const workspace = await createBlindWorkspace({
      repoRoot,
      budgetMinutes: options.budgetMinutes,
      maxTurns: options.maxTurns,
      fixtures,
      phoneFolderLabel: phoneFixtureLabel,
      accounts: accounts.brief,
    });
    record.workspace = workspace;
    teardown.defer('blind workspace', async () => {
      try {
        await keepEvidence(workspace, paths.reportDirectory);
      } finally {
        await removeBlindWorkspace(workspace);
      }
    });

    const phone = record.phone;
    if (phone !== undefined) {
      await pushSessionFiles({
        adb: phone.adb,
        teardown,
        fixturesDirectory: workspace.fixturesDirectory,
        fixtures,
      });
      if (stopping.signal.aborted) throw new Error(stopReasons.join('; '));
      // Undoes its own radio changes; a failure there leaves the plan for `restore-phone.ts`.
      await offlineFirstLaunch(phone.adb, phone.facts);
      await launchSpeely(phone.adb);
      record.phoneSetup = 'completed';
    }

    const phoneDriver =
      phone === undefined
        ? undefined
        : await adbDriver({ phone, workspace, teardown, route: oracles.route, fixtures });
    record.clipboard = phoneDriver?.clipboard;
    const driver = phoneDriver?.driver ?? dryRunDriver;
    const daemon = await startPhoneDaemon({
      socketPath: workspace.socketPath,
      actionLogPath: join(paths.reportDirectory, evidenceFiles.actionLog),
      driver,
      scrubError: scrubber([repoRoot, paths.reportDirectory, paths.dataDirectory]),
      typingPolicy: oracles.typingPolicy,
    });
    record.daemon = daemon;
    teardown.defer('phone daemon', daemon.stop);
    // A stop during setup fired before onStop could close the daemon.
    if (stopping.signal.aborted) throw new Error(stopReasons.join('; '));

    record.phase = await runAgentPhase({
      ...options,
      workspace,
      daemon,
      paths,
      teardown,
      signal: stopping.signal,
    });
    daemon.close('the session has ended');
  } catch (error) {
    record.error = error instanceof Error ? error.message : String(error);
  } finally {
    options.signal.removeEventListener('abort', handleAbort);
  }

  record.daemon?.close('the session has ended');
  const teardownFailures = await teardown.run();
  const phoneRestore = await settlePhoneRestore(paths.reportDirectory, {
    teardownFailures,
    phoneSetup: record.phoneSetup,
  });
  const findingsPath = join(paths.reportDirectory, evidenceFiles.findings);
  // Missing only when setup failed before the workspace existed, or its evidence copy failed (listed in teardownFailures).
  const findings = parseFindings(
    existsSync(findingsPath) ? await readFile(findingsPath, 'utf8') : '',
  );
  const outcome = record.phase?.outcome;
  const agentCostUsd = agentCostOf(outcome);
  const harnessErrors = record.daemon?.harnessErrors() ?? [];
  const watchGaps = hits.filter(hit => sessionFailingHitKinds.has(hit.kind));
  const hitsFail = target.type === 'staging' && hits.some(isReleaseBlockingHit);
  const passed =
    record.error === undefined &&
    teardownFailures.length === 0 &&
    stopReasons.length === 0 &&
    harnessErrors.length === 0 &&
    watchGaps.length === 0 &&
    !hitsFail &&
    (outcome?.type === 'dry-run' || outcome?.type === 'finished' || outcome?.type === 'stopped');
  const summary = sessionSummary({
    session: {
      sessionId: paths.sessionId,
      mode: mode.type,
      target: target.type === 'staging' ? { type: 'staging', origin: target.origin } : target,
      model: mode.type === 'phone' ? mode.model : undefined,
      serial: record.phone?.adb.serial,
      phoneModel: record.phone?.facts.model,
      budgetMinutes: options.budgetMinutes,
      maxTurns: options.maxTurns,
      maxBudgetUsd: options.maxBudgetUsd,
      agentCostUsd: agentCostUsd ?? null,
      startedAt: startedAt.toISOString(),
      endedAt: new Date().toISOString(),
      ledger: target.type === 'local' ? join(paths.dataDirectory, 'ledger.sqlite') : null,
      stagingAccounts: record.staging?.removals() ?? [],
      ledgerViewsEnded: record.staging?.endedViews() ?? [],
      agentOutcome: outcome ?? null,
      blindness: record.phase?.verdict ?? null,
      stopReasons,
      error: record.error ?? null,
      teardownFailures,
      phoneRestore,
      clipboard: record.clipboard ?? null,
      edgePanelsTurnedOff: record.phone?.facts.edgePanelsOn ?? [],
      harnessErrors,
      watchGaps: watchGaps.length,
      passed,
    },
    findings,
    hits,
    actions: record.daemon?.actions() ?? [],
    recordings: record.phone?.recordings() ?? [],
    evidence: evidenceFiles,
  });
  const summaryPath = join(paths.reportDirectory, 'summary.json');
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  await writeTriage(paths.reportDirectory, untriagedRecord(paths.sessionId, findings));
  return {
    reportDirectory: paths.reportDirectory,
    summaryPath,
    passed,
    findingCount: findings.length,
    oracleHitCount: hits.length,
    agentCostUsd,
  };
}
