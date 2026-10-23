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
  pointPhoneAtServer,
  pushFixtures,
  readPhoneFacts,
  readReverseTargetBefore,
  removeSessionFiles,
  restorePhoneSettings,
  restoreSmsGrant,
  isolatePhone,
  type PhoneFacts,
  type SessionAdb,
} from './android-phone-setup';
import {
  agentSettings,
  blindAgentTools,
  planAgentLaunch,
  runBlindAgent,
  type AgentOutcome,
} from './agent-launch';
import type { BlindnessVerdict } from './blindness';
import { createBlindWorkspace, removeBlindWorkspace, type BlindWorkspace } from './blind-workspace';
import type { OracleHit } from './log-oracles';
import { startPhoneDaemon, type PhoneDaemon, type PhoneDriver } from './phone-daemon';
import { parseFindings, sessionSummary, type RecordingChunk } from './session-report';
import { startSessionServer } from './session-server';
import { markPhoneRestored, readPhoneRestorePlan, writePhoneRestorePlan } from './phone-restore';
import {
  readKeyboardState,
  restoreKeyboard,
  sessionKeyboardPackage,
  switchToSessionKeyboard,
} from './session-keyboard';
import { createTeardown, type Teardown } from './session-teardown';
import {
  hitFileSink,
  startCaptureWatch,
  startLogcatWatch,
  startProductionWatch,
  startScreenRecording,
  startServerAndLedgerWatch,
} from './session-watches';
import { syntheticFixtures, type FixtureFile } from './synthetic-fixtures';

const execFileAsync = promisify(execFile);

export type SessionMode =
  | { type: 'dry-run' }
  | { type: 'phone'; adbPath: string; requestedSerial: string | undefined; model: string };

export type SessionOptions = {
  repoRoot: string;
  mode: SessionMode;
  budgetMinutes: number;
  maxTurns: number;
  /** The session server's host port, `sessionServerPort` outside tests. */
  serverPort: number;
  /** Aborted on SIGINT/SIGTERM; teardown still runs. */
  signal: AbortSignal;
  hostEnvironment: Readonly<Record<string, string | undefined>>;
};

export type SessionResult = { reportDirectory: string; summaryPath: string; passed: boolean };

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
  mode: SessionMode,
  startedAt: Date,
): Promise<SessionPaths> {
  const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
  const target =
    mode.type === 'dry-run'
      ? 'dry-run'
      : `${mode.requestedSerial ?? 'phone'}-${mode.model.replace(/[^\w.-]/g, '-')}`;
  const sessionId = `${stamp}-${target}`;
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
  serverPort: number;
  sink: ReturnType<typeof hitFileSink>;
  /** Stops the session: a phone request reached production, or capture was switched on. */
  onStop: (reason: string) => void;
}): Promise<PhoneSetup> {
  const { mode, teardown, reportDirectory, serverPort, sink } = options;
  const adb = await admitPhone({ adbPath: mode.adbPath, requestedSerial: mode.requestedSerial });
  const facts = await readPhoneFacts(adb);
  const keyboard = await readKeyboardState(adb);
  // Before the first change: a harness killed mid-session leaves this for `restore-phone.ts`.
  await writePhoneRestorePlan(reportDirectory, {
    serial: adb.serial,
    facts,
    keyboard,
    reverseTargetBefore: await readReverseTargetBefore(adb, serverPort),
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
  const redirect = await pointPhoneAtServer(adb, serverPort);
  // Only a phone that was pointed somewhere can have requests still on their way into Cloud Logging.
  teardown.defer('late production entries', async () => {
    process.stderr.write('Reading production logs for a few more minutes, for late entries…\n');
    await production.settle();
  });
  teardown.defer('adb reverse mapping', redirect.restore);
  // Its own step, after the settings step in teardown's reverse order: a failed setting never skips the capture check.
  teardown.defer('capture check and SMS grant', () => restoreSmsGrant(adb, facts));
  teardown.defer('phone settings', () => restorePhoneSettings(adb, facts));
  await isolatePhone(adb, facts);
  await switchToSessionKeyboard(adb, keyboard);
  teardown.defer("owner's keyboard", () => restoreKeyboard(adb, keyboard));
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
  serverPort,
}: {
  phone: PhoneSetup;
  workspace: BlindWorkspace;
  teardown: Teardown;
  serverPort: number;
}): Promise<{ driver: PhoneDriver; clipboard: ClipboardOutcome }> {
  const driver = await createAdbPhoneDriver({
    adb: phone.adb,
    facts: phone.facts,
    screensDirectory: workspace.screensDirectory,
    serverPort,
    keyboardPackage: phone.keyboardPackage,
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

/**
 * After teardown: a phone that was fully put back has its restore plan marked done; otherwise the plan stays for
 * `restore-phone.ts`, and stderr says so.
 */
async function settlePhoneRestore(
  reportDirectory: string,
  teardownFailureCount: number,
): Promise<'restored' | 'needs-restore-phone' | 'phone-untouched'> {
  const plan = await readPhoneRestorePlan(reportDirectory);
  if (plan.type !== 'pending') return 'phone-untouched';
  if (teardownFailureCount > 0) {
    process.stderr.write(
      `Teardown did not finish; put the phone back with: npx tsx scripts/device/exploratory/restore-phone.ts ${reportDirectory}\n`,
    );
    return 'needs-restore-phone';
  }
  await markPhoneRestored(reportDirectory);
  return 'restored';
}

/** One exploratory session end to end: set up, run the blind agent, record, and always tear down. */
export async function runExploratorySession(options: SessionOptions): Promise<SessionResult> {
  const { repoRoot, mode } = options;
  const startedAt = new Date();
  const paths = await createSessionPaths(repoRoot, mode, startedAt);
  const teardown = createTeardown();
  const hits: OracleHit[] = [];
  const sink = hitFileSink(join(paths.reportDirectory, evidenceFiles.oracleHits), hits);
  const stopping = new AbortController();
  const stopReasons: string[] = [];
  const record: {
    daemon?: PhoneDaemon;
    phone?: PhoneSetup;
    workspace?: BlindWorkspace;
    fixtures?: ReadonlyArray<FixtureFile>;
    phase?: AgentPhase;
    clipboard?: ClipboardOutcome;
    error?: string;
  } = {};
  const stopSession = (reason: string) => {
    stopReasons.push(reason);
    stopping.abort();
    record.daemon?.close(reason);
  };
  const handleAbort = () => stopSession('interrupted');
  options.signal.addEventListener('abort', handleAbort, { once: true });

  try {
    if (options.signal.aborted) throw new Error('interrupted before setup');
    const server = await startSessionServer({
      repoRoot,
      port: options.serverPort,
      dataDirectory: paths.dataDirectory,
      logPath: join(paths.reportDirectory, evidenceFiles.serverLog),
      onUnexpectedExit: description => {
        // The hit is collected before its file write, so a failed write still fails the session.
        void sink([
          { source: 'server', kind: 'server-exited', timeMs: Date.now(), detail: description },
        ]).catch(() => undefined);
        stopSession('the session server exited');
      },
    });
    teardown.defer('session server', server.stop);
    const serverWatch = startServerAndLedgerWatch({
      logPath: server.logPath,
      databasePath: server.databasePath,
      sink,
    });
    teardown.defer('server and ledger watch', serverWatch.stop);

    if (mode.type === 'phone')
      record.phone = await setUpPhone({
        mode,
        teardown,
        reportDirectory: paths.reportDirectory,
        serverPort: options.serverPort,
        sink,
        onStop: stopSession,
      });

    const fixtures = syntheticFixtures(seoulDate(startedAt));
    const workspace = await createBlindWorkspace({
      repoRoot,
      budgetMinutes: options.budgetMinutes,
      maxTurns: options.maxTurns,
      fixtures,
      phoneFolderLabel: phoneFixtureLabel,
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
      await pushFixtures(phone.adb, workspace.fixturesDirectory, fixtures);
      teardown.defer('session files on the phone', () => removeSessionFiles(phone.adb));
      if (stopping.signal.aborted) throw new Error(stopReasons.join('; '));
      await offlineFirstLaunch(phone.adb);
      await launchSpeely(phone.adb);
    }

    const phoneDriver =
      phone === undefined
        ? undefined
        : await adbDriver({ phone, workspace, teardown, serverPort: options.serverPort });
    record.clipboard = phoneDriver?.clipboard;
    const driver = phoneDriver?.driver ?? dryRunDriver;
    const daemon = await startPhoneDaemon({
      socketPath: workspace.socketPath,
      actionLogPath: join(paths.reportDirectory, evidenceFiles.actionLog),
      driver,
      scrubError: scrubber([repoRoot, paths.reportDirectory, paths.dataDirectory]),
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
  const phoneRestore = await settlePhoneRestore(paths.reportDirectory, teardownFailures.length);
  const findingsPath = join(paths.reportDirectory, evidenceFiles.findings);
  // Missing only when setup failed before the workspace existed, or its evidence copy failed (listed in teardownFailures).
  const findingsText = existsSync(findingsPath) ? await readFile(findingsPath, 'utf8') : '';
  const outcome = record.phase?.outcome;
  const harnessErrors = record.daemon?.harnessErrors() ?? [];
  const watchGaps = hits.filter(hit => sessionFailingHitKinds.has(hit.kind));
  const passed =
    record.error === undefined &&
    teardownFailures.length === 0 &&
    stopReasons.length === 0 &&
    harnessErrors.length === 0 &&
    watchGaps.length === 0 &&
    (outcome?.type === 'dry-run' || outcome?.type === 'finished' || outcome?.type === 'stopped');
  const summary = sessionSummary({
    session: {
      sessionId: paths.sessionId,
      mode: mode.type,
      model: mode.type === 'phone' ? mode.model : undefined,
      serial: record.phone?.adb.serial,
      phoneModel: record.phone?.facts.model,
      budgetMinutes: options.budgetMinutes,
      maxTurns: options.maxTurns,
      startedAt: startedAt.toISOString(),
      endedAt: new Date().toISOString(),
      ledger: join(paths.dataDirectory, 'ledger.sqlite'),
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
    findings: parseFindings(findingsText),
    hits,
    actions: record.daemon?.actions() ?? [],
    recordings: record.phone?.recordings() ?? [],
    evidence: evidenceFiles,
  });
  const summaryPath = join(paths.reportDirectory, 'summary.json');
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  return { reportDirectory: paths.reportDirectory, summaryPath, passed };
}
