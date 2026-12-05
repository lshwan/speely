import { execFile } from 'node:child_process';
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import {
  agentEnvironment,
  agentSettings,
  blindAgentTools,
  planAgentLaunch,
  runBlindAgent,
} from '../../scripts/device/exploratory/agent-launch';
import {
  admitPhone,
  isolatePhone,
  offlineFirstLaunch,
  pointPhoneAtServer,
  readOwnerDataServices,
  readPhoneFacts,
  restorePhoneSettings,
  restoreReverseMapping,
  restoreSmsGrant,
  sessionAdb,
  type PhoneFacts,
  type PhoneRoute,
  type SessionAdb,
} from '../../scripts/device/exploratory/android-phone-setup';
import {
  enabledInputMethods,
  foldStates,
  foregroundPackage,
  inputMethodIds,
  visibleWindows,
  hasNotificationListener,
  isPermissionGranted,
  screenElements,
  shellInputText,
} from '../../scripts/device/exploratory/android-readings';
import {
  startCaptureWatch,
  startLogcatWatch,
  startScreenRecording,
  type LogcatFiles,
} from '../../scripts/device/exploratory/session-watches';
import {
  assertPortFree,
  startSessionServer,
} from '../../scripts/device/exploratory/session-server';
import {
  runExploratorySession,
  sessionExitCode,
  type SessionResult,
} from '../../scripts/device/exploratory/exploratory-session';
import {
  assertBlindLocation,
  createBlindWorkspace,
  type BlindWorkspace,
} from '../../scripts/device/exploratory/blind-workspace';
import {
  judgeBlindness,
  type BlindnessExpectation,
} from '../../scripts/device/exploratory/blindness';
import { createAdbPhoneDriver } from '../../scripts/device/exploratory/adb-phone-driver';
import { judgePickerScreen } from '../../scripts/device/exploratory/file-picker-labels';
import {
  parsePhoneCommand,
  ScreenCoveredError,
  screenRefusal,
  typingRefusal,
  windowsBlockingCapture,
} from '../../scripts/device/exploratory/phone-commands';
import { blindBrief } from '../../scripts/device/exploratory/blind-brief';
import { acceptanceBuildInstructions } from '../../scripts/build/acceptance-android-build';
import {
  readKeyboardState,
  restoreKeyboard,
  sessionKeyboardPackage,
  switchToSessionKeyboard,
} from '../../scripts/device/exploratory/session-keyboard';
import {
  markPhoneRestored,
  isolateOwnerData,
  pushSessionFiles,
  readPhoneRestorePlan,
  recordPhoneBeforeSession,
  redirectPhoneToSession,
  restorePhoneFromPlan,
  settlePhoneRestore,
  writePhoneRestorePlan,
  type PhoneRestorePlan,
} from '../../scripts/device/exploratory/phone-restore';
import { startPhoneDaemon, type PhoneDriver } from '../../scripts/device/exploratory/phone-daemon';
import { createTeardown } from '../../scripts/device/exploratory/session-teardown';
import type { OracleHit } from '../../scripts/device/exploratory/log-oracles';
import { syntheticFixtures } from '../../scripts/device/exploratory/synthetic-fixtures';

const execFileAsync = promisify(execFile);

const repoRoot = resolve(import.meta.dirname, '../..');

const scratch: string[] = [];

async function scratchDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(join(await realpath(tmpdir()), prefix));
  scratch.push(directory);
  return directory;
}

afterEach(async () => {
  for (const directory of scratch.splice(0)) await rm(directory, { recursive: true, force: true });
});

const fixtures = syntheticFixtures('2026-10-24');

async function blindWorkspace(): Promise<BlindWorkspace> {
  const workspace = await createBlindWorkspace({
    repoRoot,
    budgetMinutes: 30,
    maxTurns: 200,
    fixtures,
    phoneFolderLabel: 'Download › speely-test-files',
    accounts: { type: 'sign-up-freely' },
  });
  scratch.push(workspace.directory);
  return workspace;
}

it('refuses raw shell, installs, other packages and anything outside the fixed actions', () => {
  const refused = (argv: string[]) => parsePhoneCommand(argv).type === 'refused';
  expect(refused(['shell', 'pm', 'list', 'packages'])).toBe(true);
  expect(refused(['install', 'evil.apk'])).toBe(true);
  expect(refused(['uninstall', 'app.speely.diary'])).toBe(true);
  expect(refused(['settings', 'put', 'global', 'adb_enabled', '0'])).toBe(true);
  expect(refused(['relaunch', 'com.android.settings'])).toBe(true);
  expect(refused(['open', '--package', 'com.kakao.talk'])).toBe(true);
  expect(refused(['tap', '1;reboot', '2'])).toBe(true);
  expect(refused(['tap', '1e3', '2'])).toBe(true);
  expect(refused(['tap', '100'])).toBe(true);
  expect(refused(['wait', '61'])).toBe(true);
  expect(refused(['rotate', 'sideways'])).toBe(true);
  expect(refused(['airplane', 'maybe'])).toBe(true);
  expect(parsePhoneCommand(['tap', '100', '200'])).toEqual({
    type: 'request',
    request: { action: 'tap', x: 100, y: 200 },
  });
  expect(parsePhoneCommand(['long-press', '5', '6'])).toEqual({
    type: 'request',
    request: { action: 'long-press', x: 5, y: 6, durationMs: 800 },
  });
  expect(parsePhoneCommand(['type', '스타벅스', '☕', '$(reboot)'])).toEqual({
    type: 'request',
    request: { action: 'type', text: '스타벅스 ☕ $(reboot)' },
  });
  expect(parsePhoneCommand(['help'])).toEqual({ type: 'help' });
});

it('refuses screen input while another app is in front, and swipes that open the notification shade', () => {
  const speely = { foregroundPackage: 'app.speely.diary', heightPx: 2000, blockingWindows: [] };
  const tap = { action: 'tap', x: 10, y: 10 } as const;
  expect(screenRefusal(tap, speely)).toBeUndefined();
  expect(
    screenRefusal(tap, { ...speely, foregroundPackage: 'com.google.android.documentsui' }),
  ).toBeUndefined();
  expect(screenRefusal(tap, { ...speely, foregroundPackage: 'com.kakao.talk' })).toMatch(
    'not in front',
  );
  expect(screenRefusal(tap, { ...speely, foregroundPackage: undefined })).toMatch('not in front');
  expect(
    screenRefusal(
      { action: 'screenshot' },
      { ...speely, foregroundPackage: 'com.sec.android.app.launcher' },
    ),
  ).toMatch('not in front');
  expect(screenRefusal({ action: 'screenshot' }, speely)).toBeUndefined();
  expect(
    screenRefusal(tap, { ...speely, foregroundPackage: 'com.google.android.permissioncontroller' }),
  ).toMatch('not in front');
  expect(
    screenRefusal({ action: 'home' }, { ...speely, foregroundPackage: 'com.kakao.talk' }),
  ).toBeUndefined();
  const shade = {
    action: 'swipe',
    fromX: 500,
    fromY: 20,
    toX: 500,
    toY: 1500,
    durationMs: 300,
  } as const;
  expect(screenRefusal(shade, speely)).toMatch('notification shade');
  expect(screenRefusal({ ...shade, fromY: 1500, toY: 20 }, speely)).toBeUndefined();
});

/** Speely's text fields in the fake phone, and how reading or clearing them goes. */
type FakeField = {
  texts: string[];
  unreadable?: boolean;
  uncleared?: boolean;
  notInFront?: boolean;
};

function fakeDriver(
  foregroundPackageName = 'app.speely.diary',
  blockingWindows: ReadonlyArray<string> = [],
): PhoneDriver & {
  performed: string[];
  field: FakeField;
} {
  const performed: string[] = [];
  const field: FakeField = { texts: [] };
  return {
    performed,
    field,
    readSpeelyFields: async () => {
      if (field.unreadable === true) throw new Error('the page went away');
      if (field.notInFront === true) return { type: 'not-in-front' };
      return { type: 'read', texts: [...field.texts] };
    },
    clearSpeelyField: async index => {
      if (field.uncleared === true) throw new Error('the field is gone');
      performed.push(`clear:${index}`);
      field.texts[index] = '';
    },
    screenFacts: async () => ({
      foregroundPackage: foregroundPackageName,
      heightPx: 2000,
      blockingWindows,
    }),
    perform: async (request, step) => {
      performed.push(`${step}:${request.action}`);
      if (request.action === 'ui') throw new Error(`adb failed in ${repoRoot}/scripts`);
      return `did ${request.action}`;
    },
  };
}

async function phone(
  workspace: BlindWorkspace,
  ...argv: string[]
): Promise<{ code: number; output: string }> {
  try {
    const { stdout } = await execFileAsync(workspace.phonePath, argv, { cwd: workspace.directory });
    return { code: 0, output: stdout };
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && 'stderr' in error)
      return { code: Number(error.code), output: String(error.stderr) };
    throw error;
  }
}

it('passes only allowed actions to the driver, after the gate opens, logging every request with its step', async () => {
  const workspace = await blindWorkspace();
  const logDirectory = await scratchDirectory('speely-daemon-log-');
  const actionLogPath = join(logDirectory, 'actions.jsonl');
  const driver = fakeDriver();
  const daemon = await startPhoneDaemon({
    socketPath: workspace.socketPath,
    actionLogPath,
    driver,
    scrubError: message => message.replaceAll(repoRoot, '<harness>'),
    typingPolicy: { type: 'any-text' },
  });
  try {
    expect(await phone(workspace, 'tap', '1', '2')).toEqual({
      code: 1,
      output: '[step 1] refused: the phone is not ready yet\n',
    });
    daemon.open();
    expect((await phone(workspace, 'shell', 'reboot')).output).toMatch(
      /^\[step 2\] refused: "shell" is not a phone action/,
    );
    expect((await phone(workspace, 'install', 'x.apk')).code).toBe(1);
    expect(await phone(workspace, 'tap', '1', '2')).toEqual({
      code: 0,
      output: '[step 4] done: did tap\n',
    });
    const failed = await phone(workspace, 'ui');
    expect(failed.output).toBe(
      '[step 5] failed: the action failed: adb failed in <harness>/scripts\n',
    );
    daemon.close('the budget has run out');
    expect((await phone(workspace, 'back')).output).toBe(
      '[step 6] refused: the budget has run out\n',
    );
  } finally {
    await daemon.stop();
  }
  expect(driver.performed).toEqual(['4:tap', '5:ui']);
  const logged = (await readFile(actionLogPath, 'utf8'))
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  expect(logged.map(entry => [entry.step, entry.outcome, entry.argv[0]])).toEqual([
    [1, 'refused', 'tap'],
    [2, 'refused', 'shell'],
    [3, 'refused', 'install'],
    [4, 'done', 'tap'],
    [5, 'failed', 'ui'],
    [6, 'refused', 'back'],
  ]);
  expect(logged.every(entry => entry.endMs >= entry.startMs)).toBe(true);
  await expect(access(workspace.socketPath)).rejects.toThrow();
});

it('keeps screen input away from other apps even when the gate is open', async () => {
  const workspace = await blindWorkspace();
  const logDirectory = await scratchDirectory('speely-daemon-log-');
  const driver = fakeDriver('com.kakao.talk');
  const daemon = await startPhoneDaemon({
    socketPath: workspace.socketPath,
    actionLogPath: join(logDirectory, 'actions.jsonl'),
    driver,
    scrubError: message => message,
    typingPolicy: { type: 'any-text' },
  });
  daemon.open();
  try {
    expect((await phone(workspace, 'type', 'hello')).output).toMatch('Speely is not in front');
    expect((await phone(workspace, 'home')).code).toBe(0);
  } finally {
    await daemon.stop();
  }
  expect(driver.performed).toEqual(['2:home']);
});

it('builds the workspace outside the repository with only the brief, the phone command, fixtures and findings', async () => {
  const workspace = await blindWorkspace();
  expect(workspace.directory.startsWith(repoRoot)).toBe(false);
  expect((await readdir(workspace.directory)).toSorted()).toEqual([
    'BRIEF.md',
    'FINDINGS.md',
    'fixtures',
    'phone',
    'screens',
  ]);
  expect((await readdir(workspace.fixturesDirectory)).toSorted()).toEqual(
    fixtures.map(fixture => fixture.name).toSorted(),
  );
  expect((await stat(workspace.phonePath)).mode & 0o777).toBe(0o555);

  const texts = await Promise.all(
    [
      'BRIEF.md',
      'phone',
      'FINDINGS.md',
      ...fixtures.map(fixture => `fixtures/${fixture.name}`),
    ].map(name => readFile(join(workspace.directory, name), 'latin1')),
  );
  const repositoryWords = [
    repoRoot,
    'server/',
    'scripts/',
    'domain/',
    '/api/',
    '4183',
    '8797',
    'Jev',
    'TYPESAFE',
    'adb',
    'sqlite',
    '.spec',
    'trail',
    'CLAUDE',
  ];
  for (const text of texts) for (const word of repositoryWords) expect(text).not.toContain(word);
});

it('refuses a workspace inside the repository or below agent context files', async () => {
  const inside = join(repoRoot, '.cache', `blind-location-${process.pid}`);
  await mkdir(inside, { recursive: true });
  scratch.push(inside);
  await expect(assertBlindLocation(inside, repoRoot)).rejects.toThrow('overlaps the repository');
  await expect(assertBlindLocation(repoRoot, repoRoot)).rejects.toThrow('overlaps the repository');

  const parent = await scratchDirectory('speely-context-parent-');
  await writeFile(join(parent, 'CLAUDE.md'), '# instructions');
  await mkdir(join(parent, 'workspace'));
  await expect(assertBlindLocation(join(parent, 'workspace'), repoRoot)).rejects.toThrow(
    'CLAUDE.md',
  );
  await expect(
    createBlindWorkspace({
      repoRoot,
      budgetMinutes: 1,
      maxTurns: 1,
      fixtures,
      accounts: { type: 'sign-up-freely' },
      phoneFolderLabel: 'x',
      parentDirectory: parent,
    }),
  ).rejects.toThrow('agent context');
  expect(await readdir(parent)).toEqual(['CLAUDE.md', 'workspace']);
});

const workspaceDirectory = '/private/var/folders/xy/T/speely-blind-abc';

const expectation: BlindnessExpectation = {
  workspaceDirectory,
  allowedTools: blindAgentTools,
  forbiddenPaths: [repoRoot, '/Users/someone/.claude'],
};

const cleanInit = {
  type: 'system',
  subtype: 'init',
  cwd: workspaceDirectory,
  session_id: '6f1c',
  tools: ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep'],
  mcp_servers: [],
  model: 'claude-opus-5-5',
  permissionMode: 'dontAsk',
  slash_commands: [],
  apiKeySource: 'none',
  memory_paths: { auto: null },
  additional_directories: [],
};

it('accepts an init event that loaded only the workspace and the phone tools', () => {
  expect(judgeBlindness(cleanInit, expectation)).toMatchObject({
    type: 'blind',
    loaded: { cwd: workspaceDirectory, model: 'claude-opus-5-5' },
  });
});

it('fails the session on a repository CLAUDE.md, user memory, extra tools or another cwd', () => {
  const problems = (event: unknown) => {
    const verdict = judgeBlindness(event, expectation);
    return verdict.type === 'not-blind' ? verdict.problems.join(' | ') : '';
  };
  expect(problems({ ...cleanInit, memory_paths: { project: `${repoRoot}/CLAUDE.md` } })).toMatch(
    /names .*speely|CLAUDE\.md/,
  );
  expect(
    problems({
      ...cleanInit,
      memory_paths: ['/Users/someone/.claude/projects/x/memory/MEMORY.md'],
    }),
  ).toMatch('/Users/someone/.claude');
  expect(problems({ ...cleanInit, claude_md: ['/tmp/elsewhere/CLAUDE.md'] })).toMatch('CLAUDE.md');
  expect(problems({ ...cleanInit, tools: [...cleanInit.tools, 'WebFetch', 'Task'] })).toMatch(
    'WebFetch, Task',
  );
  expect(problems({ ...cleanInit, mcp_servers: [{ name: 'slack', status: 'connected' }] })).toMatch(
    '1 MCP servers',
  );
  expect(problems({ ...cleanInit, skills: ['trail'] })).toMatch('1 skills');
  expect(problems({ ...cleanInit, cwd: repoRoot })).toMatch('not the blind workspace');
  expect(problems({ type: 'assistant', message: {} })).toBe('the first event is not an init event');
});

it('hands the agent only what the claude CLI needs: no provider keys, no repository tools on PATH, a fresh home', () => {
  const environment = agentEnvironment({
    agentHome: '/tmp/agent-home',
    repoRoot,
    hostEnvironment: {
      PATH: `${repoRoot}/node_modules/.bin:/usr/local/bin:/usr/bin:relative/bin`,
      HOME: '/Users/someone',
      TYPESAFE_API_KEY: 'production-key',
      SPEELY_MAIL_API_KEY: 'mail-key',
      GOOGLE_APPLICATION_CREDENTIALS: '/Users/someone/gcp.json',
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token',
      LANG: 'ko_KR.UTF-8',
    },
  });
  expect(environment).toEqual({
    PATH: '/usr/local/bin:/usr/bin',
    LANG: 'ko_KR.UTF-8',
    CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token',
    HOME: '/tmp/agent-home',
    CLAUDE_CONFIG_DIR: '/tmp/agent-home/.claude',
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  });
  expect(() =>
    agentEnvironment({
      agentHome: '/tmp/h',
      repoRoot,
      hostEnvironment: { PATH: '/usr/bin', TYPESAFE_API_KEY: 'k' },
    }),
  ).toThrow('CLAUDE_CODE_OAUTH_TOKEN');
});

it('launches the agent restricted to the phone and its own findings, with no web access', async () => {
  const workspace = await blindWorkspace();
  const plan = planAgentLaunch({
    workspace,
    model: 'claude-sonnet-5-5',
    agentHome: '/tmp/h',
    settingsPath: '/tmp/h/settings.json',
    repoRoot,
    hostEnvironment: { ANTHROPIC_API_KEY: 'k', PATH: '/usr/bin' },
    maxBudgetUsd: 20,
  });
  expect(plan.cwd).toBe(workspace.directory);
  expect(plan.args).toEqual(
    expect.arrayContaining([
      '--restricted',
      '--strict-mcp-config',
      '--disable-slash-commands',
      '--no-session-persistence',
    ]),
  );
  expect(plan.args[plan.args.indexOf('--model') + 1]).toBe('claude-sonnet-5-5');
  expect(plan.args[plan.args.indexOf('--tools') + 1]).toBe('Bash,Read,Write,Edit,Glob,Grep');
  expect(plan.args[plan.args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
  const settings = JSON.stringify(agentSettings(workspace));
  expect(settings).toContain('"Bash(./phone *)"');
  expect(settings).toContain('"WebFetch","WebSearch"');
  expect(settings).toContain(`"Edit(/${workspace.directory}/phone)"`);
  expect(settings).not.toMatch(/"Bash\((?!\.\/phone)/);
  expect(agentSettings(workspace)).toMatchObject({
    enabledPlugins: {
      'cc-plugin-agents-md@builtin': false,
      'cc-plugin-privacy@builtin': false,
      'cc-plugin-plugin-authoring@builtin': false,
      'cc-plugin-telemetry@builtin': false,
      'cc-plugin-verbs@builtin': false,
    },
  });
});

async function fakeAdb(
  directory: string,
  apkOrigin: string,
): Promise<{ adbPath: string; callsPath: string }> {
  const apkDirectory = join(directory, 'apk');
  await mkdir(join(apkDirectory, 'assets/public'), { recursive: true });
  await writeFile(
    join(apkDirectory, 'assets/capacitor.config.json'),
    JSON.stringify({
      appId: 'app.speely.diary',
      plugins: { NativeModelFiles: { apiOrigin: apkOrigin } },
    }),
  );
  await writeFile(join(apkDirectory, 'assets/public/index.js'), `let n=\`${apkOrigin}\`;`);
  const apkPath = join(directory, 'base.apk');
  await execFileAsync('zip', ['-qr', apkPath, 'assets'], { cwd: apkDirectory });
  const callsPath = join(directory, 'calls.log');
  const adbPath = join(directory, 'adb');
  await writeFile(
    adbPath,
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsPath)}, args.join(' ') + '\\n');
const command = args[0] === '-s' ? args.slice(2) : args;
const words = command.join(' ');
if (words === 'devices') process.stdout.write('List of devices attached\\nR3CX20RKAED\\tdevice\\n');
else if (words === 'shell getprop ro.hardware') process.stdout.write('qcom\\n');
else if (words === 'shell pm path app.speely.diary') process.stdout.write('package:/data/app/x/base.apk\\n');
else if (command[0] === 'pull') fs.copyFileSync(${JSON.stringify(apkPath)}, command[2]);
else if (words === 'reverse --list') process.stdout.write('UsbFfs tcp:4183 tcp:8797\\nUsbFfs tcp:5000 tcp:5000\\n');
else if (command[0] === 'reverse') {}
else { process.stderr.write('unexpected: ' + words); process.exit(1); }
`,
  );
  await chmod(adbPath, 0o755);
  return { adbPath, callsPath };
}

it('refuses a phone whose installed app points at production, before any mapping or launch', async () => {
  const directory = await scratchDirectory('speely-fake-adb-');
  const { adbPath, callsPath } = await fakeAdb(directory, 'https://speely.app');
  await expect(
    admitPhone({
      adbPath,
      requestedSerial: undefined,
      route: { type: 'adb-reverse', serverPort: 8797 },
    }),
  ).rejects.toThrow(/speely\.app/);
  const calls = await readFile(callsPath, 'utf8');
  expect(calls).not.toMatch(/reverse|monkey|am start|svc|input/);
});

it('refuses to run when adb reverse maps anything beside the session server, and puts the mapping back', async () => {
  const directory = await scratchDirectory('speely-fake-adb-');
  const { adbPath, callsPath } = await fakeAdb(directory, 'http://127.0.0.1:4183');
  const adb = sessionAdb(adbPath, 'R3CX20RKAED');
  await expect(pointPhoneAtServer(adb, 8797)).rejects.toThrow('also found tcp:5000 → tcp:5000');
  const reverseCalls = (await readFile(callsPath, 'utf8'))
    .split('\n')
    .filter(line => line.includes('reverse'));
  expect(reverseCalls).toEqual([
    '-s R3CX20RKAED reverse --list',
    '-s R3CX20RKAED reverse tcp:4183 tcp:8797',
    '-s R3CX20RKAED reverse --list',
    '-s R3CX20RKAED reverse tcp:4183 tcp:4183',
  ]);
});

it('never takes the live beta port or a port another server answers on', async () => {
  await expect(assertPortFree(4183)).rejects.toThrow("live beta's");
  const server = createServer();
  await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const address = server.address();
  try {
    if (address === null || typeof address === 'string') throw new Error('no port');
    await expect(assertPortFree(address.port)).rejects.toThrow('Another server listens');
  } finally {
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

it('reads the phone state the daemon acts on', () => {
  expect(
    foregroundPackage(
      '  topResumedActivity=ActivityRecord{1a2b u0 app.speely.diary/.MainActivity t42}',
    ),
  ).toBe('app.speely.diary');
  expect(
    foregroundPackage('    mResumedActivity: ActivityRecord{9f u0 com.kakao.talk/.Main t7}'),
  ).toBe('com.kakao.talk');
  expect(foregroundPackage('nothing')).toBeUndefined();
  expect(
    foldStates(
      "DeviceState{identifier=0, name='CLOSED'}, DeviceState{identifier=1, name='HALF_OPENED'}, DeviceState{identifier=2, name='OPENED'}",
    ),
  ).toEqual({ type: 'foldable', foldedId: 0, unfoldedId: 2 });
  expect(foldStates("DeviceState{identifier=0, name='DEFAULT'}")).toEqual({ type: 'unsupported' });
  expect(shellInputText('hello world.csv')).toBe('hello%sworld.csv');
  expect(shellInputText('a;reboot')).toBeUndefined();
  expect(shellInputText('스타벅스')).toBeUndefined();
  const dump = [
    '<hierarchy rotation="0">',
    '<node index="0" text="12:30" resource-id="com.android.systemui:id/clock" class="android.widget.TextView" package="com.android.systemui" clickable="false" bounds="[0,0][100,50]" />',
    '<node index="1" text="카카오톡 새 메시지" class="android.widget.TextView" package="com.kakao.talk" clickable="true" bounds="[0,50][100,90]" />',
    '<node index="2" text="소비 가져오기 &amp; 기록" class="android.widget.Button" package="app.speely.diary" content-desc="" clickable="true" bounds="[10,100][300,180]" />',
    '<node index="3" text="" class="android.view.View" package="app.speely.diary" clickable="false" bounds="[0,0][1,1]" />',
    '</hierarchy>',
  ].join('');
  expect(screenElements(dump, new Set(['app.speely.diary']))).toEqual([
    '[10,100][300,180] Button "소비 가져오기 & 기록" clickable',
  ]);
});

it('fails a session whose init event shows auto memory, extra directories or another permission mode', () => {
  const problems = (event: unknown) => {
    const verdict = judgeBlindness(event, expectation);
    return verdict.type === 'not-blind' ? verdict.problems.join(' | ') : '';
  };
  expect(problems({ ...cleanInit, memory_paths: { auto: '/tmp/h/.claude/projects/x/' } })).toBe(
    'memory paths are loaded',
  );
  expect(problems({ ...cleanInit, additional_directories: ['/Users/someone'] })).toBe(
    'directories beyond the workspace are added',
  );
  expect(problems({ ...cleanInit, permissionMode: 'bypassPermissions' })).toBe(
    'permission mode is bypassPermissions, not dontAsk',
  );
  expect(
    problems({ ...cleanInit, memory_paths: undefined, additional_directories: undefined }),
  ).toBe('');
});

it('reports an agent that cannot start instead of ending the harness', async () => {
  const workspace = await blindWorkspace();
  const directory = await scratchDirectory('speely-agent-run-');
  const verdicts: unknown[] = [];
  const outcome = await runBlindAgent({
    plan: {
      command: join(directory, 'no-such-claude'),
      args: [],
      env: { PATH: '/usr/bin' },
      cwd: workspace.directory,
    },
    transcriptPath: join(directory, 'transcript.jsonl'),
    stderrPath: join(directory, 'stderr.log'),
    expectation,
    onVerdict: async verdict => {
      verdicts.push(verdict);
    },
    budgetMs: 60000,
    maxTurns: 10,
    signal: new AbortController().signal,
  });
  expect(outcome).toMatchObject({
    type: 'failed-to-start',
    message: expect.stringContaining('ENOENT'),
  });
  expect(verdicts).toEqual([]);
  expect(await readFile(join(directory, 'transcript.jsonl'), 'utf8')).toBe('');
});

it('does not count an agent that exits with an error as finished', async () => {
  const workspace = await blindWorkspace();
  const directory = await scratchDirectory('speely-agent-run-');
  const outcome = await runBlindAgent({
    plan: {
      command: process.execPath,
      args: ['-e', `console.log(${JSON.stringify(JSON.stringify(cleanInit))}); process.exit(3)`],
      env: {},
      cwd: workspace.directory,
    },
    transcriptPath: join(directory, 'transcript.jsonl'),
    stderrPath: join(directory, 'stderr.log'),
    expectation,
    onVerdict: async () => {},
    budgetMs: 60000,
    maxTurns: 10,
    signal: new AbortController().signal,
  });
  expect(outcome).toEqual({ type: 'exited-with-error', exitCode: 3, turns: 0 });
});

it('closes the phone and reports a harness error when the action log cannot be written', async () => {
  const workspace = await blindWorkspace();
  const driver = fakeDriver();
  const daemon = await startPhoneDaemon({
    socketPath: workspace.socketPath,
    actionLogPath: join(workspace.directory, 'missing-directory', 'actions.jsonl'),
    driver,
    scrubError: message => message,
    typingPolicy: { type: 'any-text' },
  });
  try {
    daemon.open();
    expect((await phone(workspace, 'tap', '1', '2')).output).toMatch(/failed: harness error/);
    expect((await phone(workspace, 'tap', '1', '2')).output).toMatch(/harness error/);
  } finally {
    await daemon.stop();
  }
  expect(driver.performed).toEqual(['1:tap']);
  expect(daemon.harnessErrors()).toHaveLength(2);
  expect(daemon.harnessErrors()[0]).toMatch(/^action log write failed/);
});

it('never starts the agent once the session is already stopping', async () => {
  const workspace = await blindWorkspace();
  const directory = await scratchDirectory('speely-agent-run-');
  const marker = join(directory, 'spawned');
  const stopping = new AbortController();
  stopping.abort();
  const outcome = await runBlindAgent({
    plan: { command: '/usr/bin/touch', args: [marker], env: {}, cwd: workspace.directory },
    transcriptPath: join(directory, 'transcript.jsonl'),
    stderrPath: join(directory, 'stderr.log'),
    expectation,
    onVerdict: async () => {},
    budgetMs: 60000,
    maxTurns: 10,
    signal: stopping.signal,
  });
  expect(outcome).toEqual({ type: 'stopped', reason: 'aborted', turns: 0 });
  await expect(access(marker)).rejects.toThrow('ENOENT');
});

function logcatFiles(directory: string): LogcatFiles {
  return {
    events: join(directory, 'logcat-speely-events.txt'),
    crash: join(directory, 'logcat-speely-crash.txt'),
    eventsStderr: join(directory, 'logcat-speely-events.stderr.txt'),
    crashStderr: join(directory, 'logcat-speely-crash.stderr.txt'),
  };
}

function byText(left: string, right: string): number {
  return left.localeCompare(right);
}

async function exitingAdb(directory: string): Promise<SessionAdb> {
  const adbPath = join(directory, 'adb');
  await writeFile(adbPath, '#!/bin/sh\nexit 0\n');
  await chmod(adbPath, 0o755);
  return sessionAdb(adbPath, 'R3CX20RKAED');
}

it('stops the logcat watch and the recordings even when their adb processes already ended (Ctrl-C, unplugged phone)', async () => {
  const directory = await scratchDirectory('speely-ended-adb-');
  const adb = await exitingAdb(directory);
  const hits: OracleHit[] = [];
  const logcat = startLogcatWatch({
    adb,
    speelyUid: 10234,
    sinceMs: Date.now(),
    files: logcatFiles(directory),
    sink: async found => {
      hits.push(...found);
    },
  });
  await mkdir(join(directory, 'recordings'));
  const recording = startScreenRecording({
    adb,
    directory: join(directory, 'recordings'),
    displayArguments: [],
  });
  await vi.waitFor(() => expect(hits).toHaveLength(2), { timeout: 5000 });
  await expect(
    Promise.race([
      Promise.all([logcat.stop(), recording.stop()]),
      new Promise((_, reject) => setTimeout(() => reject(new Error('teardown hung')), 5000)),
    ]),
  ).resolves.toBeDefined();
  expect(recording.chunks()).toHaveLength(1);
  expect(hits.map(hit => hit.detail).toSorted(byText)).toEqual([
    'the crash logcat ended: exit code 0',
    'the events logcat ended: exit code 0',
  ]);
  expect(hits.every(hit => hit.source === 'logcat' && hit.kind === 'watch-failed')).toBe(true);
});

it('reports a logcat the phone refuses as a watch gap, keeping its stderr', async () => {
  const directory = await scratchDirectory('speely-refused-logcat-');
  const adbPath = join(directory, 'adb');
  await writeFile(adbPath, "#!/bin/sh\necho 'error: device offline' >&2\nexit 1\n");
  await chmod(adbPath, 0o755);
  const hits: { kind: string; detail: string }[] = [];
  const logcat = startLogcatWatch({
    adb: sessionAdb(adbPath, 'R3CX20RKAED'),
    speelyUid: 10234,
    sinceMs: Date.now(),
    files: logcatFiles(directory),
    sink: async found => {
      hits.push(...found);
    },
  });
  await vi.waitFor(() => expect(hits).toHaveLength(2), { timeout: 5000 });
  await logcat.stop();
  expect(hits.map(hit => hit.detail).toSorted(byText)).toEqual([
    'the crash logcat ended: exit code 1',
    'the events logcat ended: exit code 1',
  ]);
  expect(hits.every(hit => hit.kind === 'watch-failed')).toBe(true);
  expect(await readFile(join(directory, 'logcat-speely-crash.stderr.txt'), 'utf8')).toBe(
    'error: device offline\n',
  );
});

/** A stand-in repository whose session server is the given script, run the way the harness runs the real one. */
async function fakeRepository(serverScript: string): Promise<string> {
  const root = await scratchDirectory('speely-fake-repo-');
  await mkdir(join(root, 'server'));
  await writeFile(join(root, 'server/index.ts'), serverScript);
  await symlink(join(repoRoot, 'node_modules'), join(root, 'node_modules'));
  return root;
}

async function freePort(): Promise<number> {
  const listener = createServer();
  await new Promise<void>(resolveListen => listener.listen(0, '127.0.0.1', resolveListen));
  const address = listener.address();
  await new Promise(resolveClose => listener.close(resolveClose));
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

const readyMessage = "process.send?.({ type: 'ready', address: 'x' });\n";

it('reports a session server that dies mid-session', async () => {
  const fakeRepo = await fakeRepository(`${readyMessage}setTimeout(() => process.exit(7), 200);\n`);
  const exits: string[] = [];
  const server = await startSessionServer({
    repoRoot: fakeRepo,
    port: await freePort(),
    dataDirectory: fakeRepo,
    logPath: join(fakeRepo, 'server.log'),
    jevKey: 'test-key',
    onUnexpectedExit: description => exits.push(description),
  });
  await vi.waitFor(() => expect(exits).toEqual(['exit code 7']), { timeout: 5000 });
  await server.stop();
  expect(exits).toEqual(['exit code 7']);
});

const dryRunJevKey = `synthetic-jev-key-${randomUUID()}`;

async function dryRunSession(serverScript: string): Promise<{
  result: SessionResult;
  hitKinds: string[];
}> {
  const result = await runExploratorySession({
    repoRoot: await fakeRepository(serverScript),
    mode: { type: 'dry-run' },
    target: { type: 'local', serverPort: await freePort(), jevKey: dryRunJevKey },
    budgetMinutes: 1,
    maxTurns: 1,
    maxBudgetUsd: 1,
    signal: new AbortController().signal,
    hostEnvironment: { PATH: process.env.PATH },
  });
  const summary = z
    .object({ oracleHits: z.array(z.object({ kind: z.string() })) })
    .parse(JSON.parse(await readFile(result.summaryPath, 'utf8')));
  return { result, hitKinds: summary.oracleHits.map(hit => hit.kind) };
}

it('keeps the Jev key out of every report file, recording only that one was set', async () => {
  const { result } = await dryRunSession(`${readyMessage}setTimeout(() => process.exit(3), 10);\n`);
  const summary = z
    .looseObject({ target: z.unknown() })
    .parse(JSON.parse(await readFile(result.summaryPath, 'utf8')));
  expect(summary.target).toEqual(expect.objectContaining({ type: 'local', jevKey: 'present' }));
  const reportFiles = await readdir(result.reportDirectory, {
    recursive: true,
    withFileTypes: true,
  });
  const contents = await Promise.all(
    reportFiles
      .filter(entry => entry.isFile())
      .map(entry => readFile(join(entry.parentPath, entry.name), 'utf8')),
  );
  expect(contents.length).toBeGreaterThan(0);
  for (const content of contents) expect(content).not.toContain(dryRunJevKey);
});

it('fails a dry-run session whose server exits on its own, with a non-zero exit code', async () => {
  const { result, hitKinds } = await dryRunSession(
    `${readyMessage}setTimeout(() => process.exit(3), 10);\n`,
  );
  expect(hitKinds).toContain('server-exited');
  expect(result.passed).toBe(false);
  expect(sessionExitCode(result)).toBe(1);
});

it('fails a dry-run session whose ledger watch could not read, with a non-zero exit code', async () => {
  const { result, hitKinds } = await dryRunSession(
    `import { writeFileSync } from 'node:fs';\nwriteFileSync(process.env.SPEELY_DB ?? '', 'not a database');\n${readyMessage}setInterval(() => undefined, 1000);\n`,
  );
  expect(hitKinds).toEqual(['watch-failed']);
  expect(result.passed).toBe(false);
  expect(sessionExitCode(result)).toBe(1);
});

const capturedOn = '<map>\n    <boolean name="enabled" value="true" />\n</map>';

function recordingAdb(captureConfig: string): SessionAdb & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    serial: 'R3CX20RKAED',
    adbPath: 'adb',
    runBinary: async () => Buffer.alloc(0),
    run: async (...args) => {
      calls.push(args.join(' '));
      return { stdout: args.includes('run-as') ? captureConfig : '' };
    },
  };
}

const facts: PhoneFacts = {
  model: 'SM-F971N',
  speelyUid: 10234,
  fold: { type: 'unsupported' },
  airplaneWasOn: false,
  wifiWasOn: true,
  mobileDataWasOn: false,
  autoRotateWasOn: true,
  userRotation: '0',
  smsPermissionWasGranted: true,
  doNotDisturbWasOff: true,
  edgePanelsOn: [{ namespace: 'secure', key: 'edge_enable' }],
  ownerDataServices: [
    {
      key: 'autofill_service',
      value: 'com.google.android.gms/com.google.android.gms.autofill.service.AutofillService',
    },
  ],
};

it('stops the session when capture turns on, even when the hit cannot be written', async () => {
  vi.useFakeTimers();
  try {
    const stops: string[] = [];
    const capture = startCaptureWatch({
      adb: recordingAdb(capturedOn),
      sink: async () => {
        throw new Error('disk full');
      },
      onCaptureOn: () => stops.push('capture on'),
    });
    await vi.advanceTimersByTimeAsync(5000);
    await capture.stop();
    expect(stops).toEqual(['capture on']);
  } finally {
    vi.useRealTimers();
  }
});

it('keeps recording logcat crashes after a hit write fails', async () => {
  const directory = await scratchDirectory('speely-logcat-writes-');
  const adbPath = join(directory, 'adb');
  const crash =
    '1792800000.123  1000  1500 I am_crash: [4242,0,app.speely.diary,948452934,java.lang.IllegalStateException,boom,App.java,12,0]';
  await writeFile(adbPath, `#!/bin/sh\necho '${crash}'\nsleep 0.2\necho '${crash}'\n`);
  await chmod(adbPath, 0o755);
  const kinds: string[] = [];
  const logcat = startLogcatWatch({
    adb: sessionAdb(adbPath, 'R3CX20RKAED'),
    speelyUid: 10234,
    sinceMs: Date.now(),
    files: logcatFiles(directory),
    sink: async found => {
      kinds.push(...found.map(hit => hit.kind));
      if (found.some(hit => hit.kind === 'app-crash')) throw new Error('disk full');
    },
  });
  await vi.waitFor(() => expect(kinds.filter(kind => kind === 'app-crash')).toHaveLength(2), {
    timeout: 5000,
  });
  await logcat.stop();
});

it('gives the SMS grant back only when the session left capture off', async () => {
  const off = recordingAdb('<map>\n    <boolean name="enabled" value="false" />\n</map>');
  await restoreSmsGrant(off, facts);
  expect(off.calls.at(-1)).toBe('shell pm grant app.speely.diary android.permission.RECEIVE_SMS');

  const on = recordingAdb(capturedOn);
  await expect(restoreSmsGrant(on, facts)).rejects.toThrow('capture is on');
  expect(on.calls.some(call => call.includes('pm grant'))).toBe(false);
});

it('restores the phone settings the session changed', async () => {
  const phone = recordingAdb(capturedOn);
  await restorePhoneSettings(phone, facts);
  expect(phone.calls).toContain('shell cmd notification set_dnd off');
  expect(phone.calls).toContain('shell cmd connectivity airplane-mode disable');
  // Wi-Fi was on and mobile data off before the session: only Wi-Fi comes back on.
  expect(phone.calls).toContain('shell svc wifi enable');
  expect(phone.calls).not.toContain('shell svc data enable');
  expect(phone.calls).toContain('shell settings put secure edge_enable 1');
  expect(phone.calls).toContain(
    'shell settings put secure autofill_service com.google.android.gms/com.google.android.gms.autofill.service.AutofillService',
  );
  expect(phone.calls.some(call => call.includes('pm grant'))).toBe(false);
});

it('turns the edge panels and autofill off for the session along with SMS and notifications', async () => {
  const phone = recordingAdb(capturedOn);
  await isolatePhone(phone, facts);
  expect(phone.calls).toEqual([
    'shell pm revoke app.speely.diary android.permission.RECEIVE_SMS',
    'shell cmd notification set_dnd on',
    'shell settings put secure edge_enable 0',
    'shell settings delete secure autofill_service',
    'shell settings get secure autofill_service',
  ]);
});

/** A phone whose `settings get secure <key>` answers from the given values, or fails for `unreadable`. */
function settingsAdb(values: Readonly<Record<string, string>>, unreadable?: string): SessionAdb {
  return {
    serial: 'R3CX20RKAED',
    adbPath: 'adb',
    runBinary: async () => Buffer.alloc(0),
    run: async (...args) => {
      const key = args.at(-1) ?? '';
      if (key === unreadable) throw new Error('adb: device offline');
      return { stdout: `${values[key] ?? 'null'}\n` };
    },
  };
}

it('reads the autofill and credential services to turn off, refusing one it cannot read or put back', async () => {
  const googleAutofill =
    'com.google.android.gms/com.google.android.gms.autofill.service.AutofillService';
  expect(
    await readOwnerDataServices(
      settingsAdb({
        autofill_service: googleAutofill,
        credential_service: 'com.samsung.android.samsungpass/.CredentialProviderService',
      }),
    ),
  ).toEqual([
    { key: 'autofill_service', value: googleAutofill },
    {
      key: 'credential_service',
      value: 'com.samsung.android.samsungpass/.CredentialProviderService',
    },
  ]);
  expect(await readOwnerDataServices(settingsAdb({}))).toEqual([]);
  await expect(readOwnerDataServices(settingsAdb({}, 'autofill_service'))).rejects.toThrow(
    'device offline',
  );
  await expect(
    readOwnerDataServices(settingsAdb({ autofill_service: 'x;reboot' })),
  ).rejects.toThrow('cannot be restored exactly');
  // The phone's shell would expand `$Service` on the way back and write a different value.
  await expect(
    readOwnerDataServices(settingsAdb({ autofill_service: 'com.example/.Outer$Service' })),
  ).rejects.toThrow('cannot be restored exactly');
});

it('puts the whole phone back from a saved plan, the SMS grant last and only with capture off', async () => {
  const reportDirectory = await scratchDirectory('speely-restore-plan-');
  const plan: PhoneRestorePlan = {
    serial: 'R3CX20RKAED',
    facts,
    keyboard: {
      ownerKeyboard: 'com.samsung.android.honeyboard/.service.HoneyBoardService',
      sessionKeyboard: 'com.android.adbkeyboard/.AdbIME',
      sessionKeyboardWasEnabled: false,
    },
    apiRoute: { type: 'adb-reverse', targetBefore: 'tcp:4183' },
  };
  await writePhoneRestorePlan(reportDirectory, plan);
  const saved = await readPhoneRestorePlan(reportDirectory);
  expect(saved).toEqual({ type: 'pending', plan });

  const phone = recordingAdb('<map>\n    <boolean name="enabled" value="false" />\n</map>');
  const failures = await restorePhoneFromPlan(phone, plan);
  // The stand-in phone never reports the owner's keyboard back, so that one step fails and the rest still run.
  expect(failures.map(failure => failure.label)).toEqual(["owner's keyboard"]);
  expect(phone.calls[0]).toBe(
    'shell ime set com.samsung.android.honeyboard/.service.HoneyBoardService',
  );
  expect(phone.calls).toContain('shell settings put secure edge_enable 1');
  expect(phone.calls).toContain(
    'shell rm -rf /sdcard/Download/speely-test-files /data/local/tmp/speely-session-shot.png',
  );
  // Speely is stopped and capture shown off before the port can reach the live beta again.
  const grant = phone.calls.indexOf(
    'shell pm grant app.speely.diary android.permission.RECEIVE_SMS',
  );
  const stop = phone.calls.lastIndexOf('shell am force-stop app.speely.diary');
  expect(phone.calls.at(-1)).toBe('reverse tcp:4183 tcp:4183');
  expect(grant).toBeGreaterThan(0);
  expect(phone.calls.indexOf('shell am force-stop app.speely.diary')).toBeLessThan(grant);
  expect(stop).toBe(phone.calls.length - 2);

  const captureOn = recordingAdb(capturedOn);
  const refused = await restorePhoneFromPlan(captureOn, plan);
  expect(refused.map(failure => failure.label)).toContain('capture check and SMS grant');
  expect(captureOn.calls.some(call => call.includes('pm grant'))).toBe(false);

  await markPhoneRestored(reportDirectory);
  expect(await readPhoneRestorePlan(reportDirectory)).toEqual({ type: 'restored' });
  expect(await readPhoneRestorePlan(await scratchDirectory('speely-no-plan-'))).toEqual({
    type: 'missing',
  });
});

it('reads a pending plan an older harness wrote, before the API route had a type', async () => {
  const reportDirectory = await scratchDirectory('speely-legacy-plan-');
  const keyboard = {
    ownerKeyboard: 'com.samsung.android.honeyboard/.service.HoneyBoardService',
    sessionKeyboard: 'com.android.adbkeyboard/.AdbIME',
    sessionKeyboardWasEnabled: false,
  };
  const legacy = { serial: 'R3CX20RKAED', facts, keyboard };
  await writeFile(
    join(reportDirectory, 'phone-restore.json'),
    JSON.stringify({ ...legacy, reverseTargetBefore: 'tcp:4183' }),
  );
  expect(await readPhoneRestorePlan(reportDirectory)).toEqual({
    type: 'pending',
    plan: { ...legacy, apiRoute: { type: 'adb-reverse', targetBefore: 'tcp:4183' } },
  });
  // A session that found no mapping wrote no reverseTargetBefore at all.
  await writeFile(join(reportDirectory, 'phone-restore.json'), JSON.stringify(legacy));
  expect(await readPhoneRestorePlan(reportDirectory)).toEqual({
    type: 'pending',
    plan: { ...legacy, apiRoute: { type: 'adb-reverse' } },
  });
});

it('removes the app port mapping at restore only while it is still there', async () => {
  const withoutMapping = recordingAdb('');
  await restoreReverseMapping(withoutMapping, undefined);
  expect(withoutMapping.calls).toEqual(['reverse --list']);

  const mappedCalls: string[] = [];
  const withMapping: SessionAdb = {
    ...recordingAdb(''),
    run: async (...args) => {
      mappedCalls.push(args.join(' '));
      return { stdout: args.includes('--list') ? 'R3CX20RKAED tcp:4183 tcp:8797\n' : '' };
    },
  };
  await restoreReverseMapping(withMapping, undefined);
  expect(mappedCalls).toEqual(['reverse --list', 'reverse --remove tcp:4183']);
});

it('marks the plan restored only when every phone step of teardown succeeded', async () => {
  const plan: PhoneRestorePlan = {
    serial: 'R3CX20RKAED',
    facts,
    keyboard: {
      ownerKeyboard: 'com.samsung.android.honeyboard/.service.HoneyBoardService',
      sessionKeyboard: 'com.android.adbkeyboard/.AdbIME',
      sessionKeyboardWasEnabled: false,
    },
    apiRoute: { type: 'adb-reverse' },
  };
  const clean = await scratchDirectory('speely-settle-clean-');
  await writePhoneRestorePlan(clean, plan);
  // A step that does not touch the phone leaves nothing for recovery to put back.
  expect(
    await settlePhoneRestore(clean, {
      teardownFailures: [{ label: 'session server', message: 'exit 1' }],
      phoneSetup: 'completed',
    }),
  ).toBe('restored');
  expect(await readPhoneRestorePlan(clean)).toEqual({ type: 'restored' });

  const failed = await scratchDirectory('speely-settle-failed-');
  await writePhoneRestorePlan(failed, plan);
  expect(
    await settlePhoneRestore(failed, {
      teardownFailures: [{ label: 'phone settings', message: 'device offline' }],
      phoneSetup: 'completed',
    }),
  ).toBe('needs-restore-phone');
  expect(await readPhoneRestorePlan(failed)).toEqual({ type: 'pending', plan });

  // Setup cut short may have left a change whose own undo failed, though teardown reported nothing.
  const interrupted = await scratchDirectory('speely-settle-interrupted-');
  await writePhoneRestorePlan(interrupted, plan);
  expect(
    await settlePhoneRestore(interrupted, { teardownFailures: [], phoneSetup: 'changing' }),
  ).toBe('needs-restore-phone');
  expect(await readPhoneRestorePlan(interrupted)).toEqual({ type: 'pending', plan });

  // Refused before the first change (no gcloud login, say): nothing to restore, and later sessions go ahead.
  const unchanged = await scratchDirectory('speely-settle-unchanged-');
  await writePhoneRestorePlan(unchanged, plan);
  expect(
    await settlePhoneRestore(unchanged, { teardownFailures: [], phoneSetup: 'unchanged' }),
  ).toBe('phone-untouched');
  expect(await readPhoneRestorePlan(unchanged)).toEqual({ type: 'restored' });

  expect(
    await settlePhoneRestore(await scratchDirectory('speely-settle-none-'), {
      teardownFailures: [],
      phoneSetup: 'unchanged',
    }),
  ).toBe('phone-untouched');
  await expect(
    readPhoneRestorePlan(join(await scratchDirectory('speely-settle-'), 'mistyped')),
  ).rejects.toThrow('No such report directory');
});

it('undoes the keyboard switch at teardown when the switch and its own undo both failed', async () => {
  const keyboards = keyboardAdb({ installed: [adbKeyboard] });
  const phone = { ...keyboards, broken: true };
  const failing: SessionAdb = {
    ...keyboards,
    run: async (...args) => {
      if (phone.broken && args.join(' ').startsWith('shell ime set'))
        throw new Error('device offline');
      return keyboards.run(...args);
    },
  };
  const teardown = createTeardown();
  await expect(
    isolateOwnerData({
      adb: failing,
      teardown,
      facts,
      keyboard: {
        ownerKeyboard,
        sessionKeyboard: adbKeyboard,
        sessionKeyboardWasEnabled: false,
      },
    }),
  ).rejects.toThrow('device offline');
  phone.broken = false;
  const failures = await teardown.run();
  expect(failures.map(failure => failure.label)).not.toContain("owner's keyboard");
  expect(keyboards.calls).toContain(`shell ime set ${ownerKeyboard}`);
});

it('undoes the port mapping at teardown when the session server was refused and its own undo failed', async () => {
  const calls: string[] = [];
  const phone = { mapped: false, broken: true };
  const adb: SessionAdb = {
    ...recordingAdb(''),
    run: async (...args) => {
      const call = args.join(' ');
      calls.push(call);
      if (call === 'reverse tcp:4183 tcp:8797') phone.mapped = true;
      if (call === 'reverse --remove tcp:4183') {
        if (phone.broken) throw new Error('device offline');
        phone.mapped = false;
      }
      if (call !== 'reverse --list') return { stdout: '' };
      const mappings = ['R3CX20RKAED tcp:5000 tcp:5000'];
      return {
        stdout: [...mappings, ...(phone.mapped ? ['R3CX20RKAED tcp:4183 tcp:8797'] : [])].join(
          '\n',
        ),
      };
    },
  };
  const teardown = createTeardown();
  await expect(
    redirectPhoneToSession({ adb, teardown, serverPort: 8797, reverseTargetBefore: undefined }),
  ).rejects.toThrow('device offline');
  expect(phone.mapped).toBe(true);
  phone.broken = false;
  expect(await teardown.run()).toEqual([]);
  expect(phone.mapped).toBe(false);
  expect(calls.slice(-3)).toEqual([
    'shell am force-stop app.speely.diary',
    'reverse --list',
    'reverse --remove tcp:4183',
  ]);
});

it('removes the session files at teardown when the fixture push failed halfway', async () => {
  const calls: string[] = [];
  const adb: SessionAdb = {
    ...recordingAdb(''),
    run: async (...args) => {
      calls.push(args.join(' '));
      if (args[0] === 'push' && calls.filter(call => call.startsWith('push')).length === 2)
        throw new Error('device offline');
      return { stdout: '' };
    },
  };
  const teardown = createTeardown();
  await expect(
    pushSessionFiles({
      adb,
      teardown,
      fixturesDirectory: '/tmp/fixtures',
      fixtures: syntheticFixtures('2026-10-24'),
    }),
  ).rejects.toThrow('device offline');
  expect(await teardown.run()).toEqual([]);
  expect(calls.at(-1)).toBe(
    'shell rm -rf /sdcard/Download/speely-test-files /data/local/tmp/speely-session-shot.png',
  );
});

it('names the report directory whose restore plan cannot be read', async () => {
  const reportsRoot = await scratchDirectory('speely-reports-');
  const broken = join(reportsRoot, 'session-a');
  const later = join(reportsRoot, 'session-b');
  await mkdir(broken);
  await mkdir(later);
  await writeFile(join(broken, 'phone-restore.json'), '{"serial": 1}');
  await expect(
    recordPhoneBeforeSession({
      adb: readablePhone(),
      reportDirectory: later,
      route: { type: 'adb-reverse', serverPort: 8797 },
    }),
  ).rejects.toThrow(join(broken, 'phone-restore.json'));
});

/** A phone with Speely installed, whose keyboard follows `keyboardAdb`; every call is recorded. */
function readablePhone(
  options: { currentKeyboard?: string; globalSettings?: Readonly<Record<string, string>> } = {},
): SessionAdb & { calls: string[] } {
  const keyboards = keyboardAdb({
    installed: [adbKeyboard],
    currentKeyboard: options.currentKeyboard,
  });
  return {
    ...keyboards,
    run: async (...args) => {
      const [, , , namespace, key] = args;
      const globalSetting =
        args.slice(0, 3).join(' ') === 'shell settings get' && namespace === 'global'
          ? { wifi_on: '1', mobile_data: '1', ...options.globalSettings }[key ?? '']
          : undefined;
      if (globalSetting !== undefined) {
        keyboards.calls.push(args.join(' '));
        return { stdout: `${globalSetting}\n` };
      }
      if (args.join(' ').startsWith('shell cmd package list packages')) {
        keyboards.calls.push(args.join(' '));
        return { stdout: 'package:app.speely.diary uid:10234\n' };
      }
      return keyboards.run(...args);
    },
  };
}

const phoneChanges =
  /settings (put|delete)|pm (grant|revoke)|ime (set|enable|disable)|reverse (tcp:|--remove)|set_dnd|airplane-mode|rm /;

it('writes the restore plan from reads alone, before the session changes anything', async () => {
  const reportsRoot = await scratchDirectory('speely-reports-');
  const reportDirectory = join(reportsRoot, 'session-a');
  await mkdir(reportDirectory);
  const phone = readablePhone();
  const { keyboard } = await recordPhoneBeforeSession({
    adb: phone,
    reportDirectory,
    route: { type: 'adb-reverse', serverPort: 8797 },
  });
  expect(keyboard.ownerKeyboard).toBe(ownerKeyboard);
  expect(phone.calls.filter(call => phoneChanges.test(call))).toEqual([]);
  expect(await readPhoneRestorePlan(reportDirectory)).toMatchObject({
    type: 'pending',
    plan: { serial: 'R3CX20RKAED', keyboard },
  });
});

it('records Wi-Fi as off when airplane mode is what keeps it off, and as on when it beat airplane mode', async () => {
  const offUnderAirplane = await readPhoneFacts(
    readablePhone({ globalSettings: { airplane_mode_on: '1', wifi_on: '3', mobile_data: '1' } }),
  );
  expect(offUnderAirplane).toMatchObject({
    airplaneWasOn: true,
    wifiWasOn: false,
    mobileDataWasOn: true,
  });
  // Wi-Fi remembered under airplane mode is never touched, so Android keeps bringing it back.
  const restoring = recordingAdb('');
  await restorePhoneSettings(restoring, offUnderAirplane);
  vi.useFakeTimers();
  try {
    const launched = offlineFirstLaunch(restoring, offUnderAirplane);
    await vi.runAllTimersAsync();
    await launched;
  } finally {
    vi.useRealTimers();
  }
  expect(restoring.calls.filter(call => call.startsWith('shell svc wifi'))).toEqual([]);
  expect(restoring.calls).toContain('shell svc data disable');

  const onDespiteAirplane = await readPhoneFacts(
    readablePhone({ globalSettings: { airplane_mode_on: '1', wifi_on: '2' } }),
  );
  expect(onDespiteAirplane.wifiWasOn).toBe(true);
  await expect(
    readPhoneFacts(readablePhone({ globalSettings: { wifi_on: 'null' } })),
  ).rejects.toThrow('wifi_on');
  // A multi-SIM phone keeps data per subscription and reads `null` here while data is on.
  await expect(
    readPhoneFacts(readablePhone({ globalSettings: { mobile_data: 'null' } })),
  ).rejects.toThrow('mobile_data');
});

it('runs on a phone that cannot fold: read as such, and its restore leaves the device states alone', async () => {
  const phone = readablePhone();
  const oneShapeFacts = await readPhoneFacts(phone);
  expect(phone.calls).toContain('shell cmd device_state print-states');
  expect(oneShapeFacts.fold).toEqual({ type: 'unsupported' });
  const restoring = recordingAdb('');
  await restorePhoneSettings(restoring, oneShapeFacts);
  expect(restoring.calls.filter(call => call.includes('device_state'))).toEqual([]);
});

it('refuses a phone that an earlier session left unrestored', async () => {
  const reportsRoot = await scratchDirectory('speely-reports-');
  const earlier = join(reportsRoot, 'session-a');
  const later = join(reportsRoot, 'session-b');
  await mkdir(earlier);
  await mkdir(later);
  await recordPhoneBeforeSession({
    adb: readablePhone(),
    reportDirectory: earlier,
    route: { type: 'adb-reverse', serverPort: 8797 },
  });
  await expect(
    recordPhoneBeforeSession({
      adb: readablePhone(),
      reportDirectory: later,
      route: { type: 'adb-reverse', serverPort: 8797 },
    }),
  ).rejects.toThrow(`restore-phone.ts ${earlier}`);
  expect(await readPhoneRestorePlan(later)).toEqual({ type: 'missing' });

  await markPhoneRestored(earlier);
  const stillOnSessionKeyboard = readablePhone({ currentKeyboard: adbKeyboard });
  await expect(
    recordPhoneBeforeSession({
      adb: stillOnSessionKeyboard,
      reportDirectory: later,
      route: { type: 'adb-reverse', serverPort: 8797 },
    }),
  ).rejects.toThrow('still on the session keyboard');
  expect(await readPhoneRestorePlan(later)).toEqual({ type: 'missing' });
});

const ownerKeyboard = 'com.samsung.android.honeyboard/.service.HoneyBoardService';

const adbKeyboard = 'com.android.adbkeyboard/.AdbIME';

/** A phone whose keyboard settings follow `ime enable/disable/set`, failing whatever `failOn` names. */
function keyboardAdb(options: {
  installed: ReadonlyArray<string>;
  failOn?: string;
  currentKeyboard?: string;
}): SessionAdb & { calls: string[] } {
  const calls: string[] = [];
  const state = { current: options.currentKeyboard ?? ownerKeyboard, enabled: [ownerKeyboard] };
  return {
    calls,
    serial: 'R3CX20RKAED',
    adbPath: 'adb',
    runBinary: async () => Buffer.alloc(0),
    run: async (...args) => {
      const call = args.join(' ');
      calls.push(call);
      if (options.failOn !== undefined && call === options.failOn) throw new Error('adb failed');
      const [, command, verb, target] = args;
      if (call === 'shell settings get secure default_input_method')
        return { stdout: `${state.current}\n` };
      if (call === 'shell settings get secure enabled_input_methods')
        return { stdout: `${state.enabled.join(':')}\n` };
      if (call === 'shell ime list -a -s')
        return { stdout: `${[ownerKeyboard, ...options.installed].join('\n')}\n` };
      if (command === 'ime' && verb === 'set' && target !== undefined) state.current = target;
      if (command === 'ime' && verb === 'enable' && target !== undefined)
        state.enabled = [...state.enabled, target];
      if (command === 'ime' && verb === 'disable')
        state.enabled = state.enabled.filter(id => id !== target);
      return { stdout: '' };
    },
  };
}

it("switches to the session keyboard and puts the owner's back, or refuses without one", async () => {
  const phone = keyboardAdb({ installed: [adbKeyboard] });
  const keyboard = await readKeyboardState(phone);
  expect(keyboard).toEqual({
    ownerKeyboard,
    sessionKeyboard: adbKeyboard,
    sessionKeyboardWasEnabled: false,
  });
  expect(sessionKeyboardPackage(keyboard)).toBe('com.android.adbkeyboard');
  await switchToSessionKeyboard(phone, keyboard);
  expect(phone.calls).toContain(`shell ime enable ${adbKeyboard}`);
  expect(phone.calls).toContain(`shell ime set ${adbKeyboard}`);
  await restoreKeyboard(phone, keyboard);
  expect(phone.calls.slice(-3)).toEqual([
    `shell ime set ${ownerKeyboard}`,
    `shell ime disable ${adbKeyboard}`,
    'shell settings get secure default_input_method',
  ]);

  const bare = keyboardAdb({ installed: ['com.google.android.inputmethod.latin/.LatinIME'] });
  await expect(readKeyboardState(bare)).rejects.toThrow('No session keyboard');
  expect(bare.calls.some(call => call.startsWith('shell ime set'))).toBe(false);
});

it("puts the owner's keyboard back when switching fails halfway", async () => {
  const phone = keyboardAdb({ installed: [adbKeyboard], failOn: `shell ime set ${adbKeyboard}` });
  await expect(switchToSessionKeyboard(phone, await readKeyboardState(phone))).rejects.toThrow(
    'adb failed',
  );
  expect(phone.calls.slice(-3)).toEqual([
    `shell ime set ${ownerKeyboard}`,
    `shell ime disable ${adbKeyboard}`,
    'shell settings get secure default_input_method',
  ]);
});

const windowDump = (windows: ReadonlyArray<{ title: string; line: string; visible: boolean }>) =>
  [
    'WINDOW MANAGER WINDOWS (dumpsys window windows)',
    ...windows.map(
      (window, position) =>
        `  Window #${position} Window{a1b2c3 u0 ${window.title}}:\n    mDisplayId=0 rootTaskId=1\n    ${window.line}\n    mAttrs={(0,0)(fillxfill) ty=${window.title.includes('/') ? 'BASE_APPLICATION' : window.title.toUpperCase()} fmt=TRANSLUCENT}\n    isOnScreen=${window.visible}\n    isVisible=${window.visible}`,
    ),
  ].join('\n');

it('refuses screenshots and UI dumps while any window beside Speely, the session keyboard and the bars is visible', () => {
  const dump = windowDump([
    { title: 'Status_Bar', line: 'mOwnerUid=10135 package=com.android.systemui', visible: true },
    {
      title: 'app.speely.diary/app.speely.diary.MainActivity',
      line: 'mOwnerUid=10234 package=app.speely.diary',
      visible: true,
    },
    {
      title: 'InputMethod',
      line: 'mOwnerUid=10301 package=com.android.adbkeyboard',
      visible: true,
    },
    {
      title: 'EdgePanel',
      line: 'mOwnerUid=10140 package=com.samsung.android.app.cocktailbarservice',
      visible: false,
    },
  ]);
  const windows = visibleWindows(dump);
  expect(windows.map(window => window.packageName)).toEqual([
    'com.android.systemui',
    'app.speely.diary',
    'com.android.adbkeyboard',
  ]);
  const allowed = new Set(['app.speely.diary', 'com.android.adbkeyboard']);
  expect(
    windowsBlockingCapture(
      windows.map(window =>
        window.packageName === 'com.android.systemui'
          ? { ...window, windowType: 'STATUS_BAR' }
          : window,
      ),
      allowed,
    ),
  ).toEqual([]);
  const withPanel = visibleWindows(dump.replace('isVisible=false', 'isVisible=true'));
  expect(windowsBlockingCapture(withPanel, allowed)).toContainEqual(
    'EdgePanel (com.samsung.android.app.cocktailbarservice, EDGEPANEL)',
  );
  expect(windowsBlockingCapture([], allowed)).toEqual(['the window list was unreadable']);

  const covered = {
    foregroundPackage: 'app.speely.diary',
    heightPx: 2000,
    blockingWindows: ['EdgePanel'],
  };
  expect(screenRefusal({ action: 'screenshot' }, covered)).toBe('blocked: overlay');
  expect(screenRefusal({ action: 'ui' }, covered)).toBe('blocked: overlay');
  expect(screenRefusal({ action: 'tap', x: 1, y: 1 }, covered)).toBeUndefined();
});

it('tells the agent only "blocked: overlay" and keeps the window names in the action log', async () => {
  const workspace = await blindWorkspace();
  const logDirectory = await scratchDirectory('speely-daemon-log-');
  const actionLogPath = join(logDirectory, 'actions.jsonl');
  const driver = fakeDriver('app.speely.diary', ['ClipboardOverlay (com.android.systemui, TOAST)']);
  const daemon = await startPhoneDaemon({
    socketPath: workspace.socketPath,
    actionLogPath,
    driver,
    scrubError: message => message,
    typingPolicy: { type: 'any-text' },
  });
  try {
    daemon.open();
    expect(await phone(workspace, 'screenshot')).toEqual({
      code: 1,
      output: '[step 1] refused: blocked: overlay\n',
    });
  } finally {
    await daemon.stop();
  }
  expect(driver.performed).toEqual([]);
  expect(JSON.parse(await readFile(actionLogPath, 'utf8'))).toMatchObject({
    outcome: 'refused',
    note: 'ClipboardOverlay (com.android.systemui, TOAST)',
  });
});

const speelyOnScreen = windowDump([
  {
    title: 'app.speely.diary/app.speely.diary.MainActivity',
    line: 'package=app.speely.diary',
    visible: true,
  },
]);

const toastOnScreen = windowDump([
  {
    title: 'app.speely.diary/app.speely.diary.MainActivity',
    line: 'package=app.speely.diary',
    visible: true,
  },
  { title: 'Toast', line: 'package=com.kakao.talk', visible: true },
]);

/** A phone whose one-shell capture prints these window lists before and after it; records every adb call. */
async function bracketedCaptureDriver(options: {
  windowsBefore: string;
  windowsAfter: string;
  clockReadingsMs?: ReadonlyArray<number>;
  /** The phone's `&&` chain stops at a failed screencap: only the first read and marker are printed. */
  screencapFails?: boolean;
  uiDump?: string;
  foregroundActivities?: string;
  route?: PhoneRoute;
}) {
  const screensDirectory = await scratchDirectory('speely-screens-');
  const calls: string[] = [];
  const clock = { readings: [...(options.clockReadingsMs ?? [0, 900])] };
  const adb: SessionAdb = {
    serial: 'R3CX20RKAED',
    adbPath: 'adb',
    runBinary: async (...args) => {
      calls.push(args.join(' '));
      return Buffer.from('png');
    },
    run: async (...args) => {
      const command = args.join(' ');
      calls.push(command);
      if (command === 'exec-out uiautomator dump /dev/tty') return { stdout: options.uiDump ?? '' };
      if (command === 'shell wm size') return { stdout: 'Physical size: 1080x2340\n' };
      if (command === 'shell dumpsys activity activities')
        return { stdout: options.foregroundActivities ?? '' };
      if (command === 'shell dumpsys window windows') return { stdout: options.windowsAfter };
      const marker = /echo (\S+)/.exec(command)?.[1];
      if (marker === undefined || !command.includes('screencap')) return { stdout: '' };
      if (options.screencapFails === true)
        return { stdout: `${options.windowsBefore}\n${marker}\n` };
      return {
        stdout: `${options.windowsBefore}\n${marker}\n${marker}\n${options.windowsAfter}`,
      };
    },
  };
  const driver = await createAdbPhoneDriver({
    adb,
    facts,
    screensDirectory,
    route: options.route ?? { type: 'adb-reverse', serverPort: 8797 },
    keyboardPackage: 'com.android.adbkeyboard',
    fixtureNames: new Set(['statement.xlsx']),
    now: () => clock.readings.shift() ?? Number.POSITIVE_INFINITY,
  });
  return { driver, calls, screensDirectory };
}

it('answers fold and unfold as unsupported on a phone that cannot fold, without touching its device states', async () => {
  const { driver, calls } = await bracketedCaptureDriver({
    windowsBefore: speelyOnScreen,
    windowsAfter: speelyOnScreen,
  });
  expect(await driver.perform({ action: 'fold' }, 1)).toBe('unsupported: this phone cannot fold');
  expect(await driver.perform({ action: 'unfold' }, 2)).toBe(
    'unsupported: this phone cannot unfold',
  );
  expect(calls.filter(call => call.includes('device_state'))).toEqual([]);
});

it('reads the windows before and after the capture in the same phone shell, and hands over a clean capture', async () => {
  const { driver, calls, screensDirectory } = await bracketedCaptureDriver({
    windowsBefore: speelyOnScreen,
    windowsAfter: speelyOnScreen,
  });
  expect(await driver.perform({ action: 'screenshot' }, 7)).toBe('saved screens/0007.png');
  expect(await readdir(screensDirectory)).toEqual(['0007.png']);
  const capture = calls.find(call => call.includes('screencap')) ?? '';
  expect(capture.indexOf('dumpsys window windows')).toBeLessThan(capture.indexOf('screencap'));
  expect(capture.lastIndexOf('dumpsys window windows')).toBeGreaterThan(
    capture.indexOf('screencap'),
  );
  expect(calls.slice(-2)).toEqual([
    'exec-out cat /data/local/tmp/speely-session-shot.png',
    'shell rm -f /data/local/tmp/speely-session-shot.png',
  ]);
});

it('discards a screenshot when a window appears while it is taken, before it leaves the phone', async () => {
  const { driver, calls, screensDirectory } = await bracketedCaptureDriver({
    windowsBefore: speelyOnScreen,
    windowsAfter: toastOnScreen,
  });
  await expect(driver.perform({ action: 'screenshot' }, 7)).rejects.toThrow(ScreenCoveredError);
  expect(await readdir(screensDirectory)).toEqual([]);
  expect(calls.some(call => call.startsWith('exec-out cat'))).toBe(false);
  expect(calls.at(-1)).toBe('shell rm -f /data/local/tmp/speely-session-shot.png');
});

it('discards a screenshot when the window read before the capture was already covered', async () => {
  const { driver, calls } = await bracketedCaptureDriver({
    windowsBefore: toastOnScreen,
    windowsAfter: speelyOnScreen,
  });
  await expect(driver.perform({ action: 'screenshot' }, 7)).rejects.toThrow(ScreenCoveredError);
  expect(calls.some(call => call.startsWith('exec-out cat'))).toBe(false);
});

it('discards a screenshot when the capture failed and the bracket output is cut short', async () => {
  const { driver, calls } = await bracketedCaptureDriver({
    windowsBefore: speelyOnScreen,
    windowsAfter: speelyOnScreen,
    screencapFails: true,
  });
  await expect(driver.perform({ action: 'screenshot' }, 7)).rejects.toThrow(ScreenCoveredError);
  expect(calls.some(call => call.startsWith('exec-out cat'))).toBe(false);
});

it('discards a screenshot whose window reads were further apart than the shortest toast', async () => {
  const { driver, calls, screensDirectory } = await bracketedCaptureDriver({
    windowsBefore: speelyOnScreen,
    windowsAfter: speelyOnScreen,
    clockReadingsMs: [0, 2500],
  });
  await expect(driver.perform({ action: 'screenshot' }, 7)).rejects.toThrow(ScreenCoveredError);
  expect(await readdir(screensDirectory)).toEqual([]);
  expect(calls.some(call => call.startsWith('exec-out cat'))).toBe(false);
});

const pickerOnScreen = windowDump([
  {
    title: 'com.google.android.documentsui/com.android.documentsui.picker.PickActivity',
    line: 'package=com.google.android.documentsui',
    visible: true,
  },
]);

const pickerNode = (text: string, description = '') =>
  `<node package="com.google.android.documentsui" text="${text}" content-desc="${description}" />`;

const pickerInSessionFolder = [
  pickerNode('speely-test-files'),
  pickerNode('statement.xlsx'),
  pickerNode('', 'statement.xlsx, 12 kB, Oct 24'),
  pickerNode('오후 3:21'),
].join('');

const pickerInOwnerFiles = [
  pickerNode('Recent'),
  pickerNode('IMG_2041.jpg'),
  pickerNode('owner@example.com'),
].join('');

it('passes the picker only on positive proof of the session folder', () => {
  const fixtureNames = new Set(['statement.xlsx']);
  expect(judgePickerScreen(pickerInSessionFolder, fixtureNames)).toEqual({
    type: 'session-folder',
  });
  expect(judgePickerScreen(pickerInOwnerFiles, fixtureNames)).toEqual({
    type: 'outside-session-folder',
    unknownLabelCount: 3,
  });
  // A name that only looks like a date is still a name.
  expect(judgePickerScreen(pickerNode('Mom 12'), fixtureNames)).toMatchObject({
    unknownLabelCount: 1,
  });
  // A failed dump, or one holding only another app's window, proves nothing.
  expect(judgePickerScreen('ERROR: could not get idle state.', fixtureNames)).toEqual({
    type: 'unreadable',
  });
  expect(
    judgePickerScreen('<node package="app.speely.diary" text="anything" />', fixtureNames),
  ).toEqual({ type: 'unreadable' });
  // Only the picker's own words: some other folder, still loading or empty.
  expect(judgePickerScreen(pickerNode('Search') + pickerNode('12 kB'), fixtureNames)).toEqual({
    type: 'not-session-folder',
  });
});

it('refuses ui and screenshots while the picker shows anything but the session folder, naming no label', async () => {
  const owner = await bracketedCaptureDriver({
    windowsBefore: pickerOnScreen,
    windowsAfter: pickerOnScreen,
    uiDump: pickerInOwnerFiles,
    foregroundActivities:
      '  mResumedActivity: ActivityRecord{a1 u0 com.google.android.documentsui/.picker.PickActivity t9}',
  });
  const facts = await owner.driver.screenFacts();
  expect(facts.blockingWindows).toEqual([
    "the file picker shows 3 labels outside the session's folder",
  ]);
  await expect(owner.driver.perform({ action: 'ui' }, 1)).rejects.toThrow(ScreenCoveredError);
  await expect(owner.driver.perform({ action: 'screenshot' }, 2)).rejects.toThrow(
    ScreenCoveredError,
  );
  expect(owner.calls.some(call => call.startsWith('exec-out cat'))).toBe(false);
  expect(await readdir(owner.screensDirectory)).toEqual([]);

  // The picker seen only before the capture, and a dump that proves nothing about it.
  for (const uiDump of [
    'ERROR: null root node returned by UiTestAutomationBridge.',
    '<node package="app.speely.diary" text="Speely" />',
  ]) {
    const unproven = await bracketedCaptureDriver({
      windowsBefore: pickerOnScreen,
      windowsAfter: speelyOnScreen,
      uiDump,
    });
    await expect(unproven.driver.perform({ action: 'screenshot' }, 3)).rejects.toThrow(
      ScreenCoveredError,
    );
    expect(unproven.calls.some(call => call.startsWith('exec-out cat'))).toBe(false);
  }

  const session = await bracketedCaptureDriver({
    windowsBefore: pickerOnScreen,
    windowsAfter: pickerOnScreen,
    uiDump: pickerInSessionFolder,
  });
  expect(await session.driver.perform({ action: 'ui' }, 1)).toContain('statement.xlsx');
  expect(await session.driver.perform({ action: 'screenshot' }, 2)).toBe('saved screens/0002.png');
});

it('refuses a screenshot that the driver found covered, without telling the agent what covered it', async () => {
  const workspace = await blindWorkspace();
  const logDirectory = await scratchDirectory('speely-daemon-log-');
  const actionLogPath = join(logDirectory, 'actions.jsonl');
  const daemon = await startPhoneDaemon({
    socketPath: workspace.socketPath,
    actionLogPath,
    driver: {
      screenFacts: async () => ({
        foregroundPackage: 'app.speely.diary',
        heightPx: 2000,
        blockingWindows: [],
      }),
      perform: async () => {
        throw new ScreenCoveredError(['Toast (com.kakao.talk, TOAST)']);
      },
      readSpeelyFields: async () => ({ type: 'read', texts: [] }),
      clearSpeelyField: async () => undefined,
    },
    scrubError: message => message,
    typingPolicy: { type: 'any-text' },
  });
  try {
    daemon.open();
    expect((await phone(workspace, 'screenshot')).output).toBe(
      '[step 1] refused: blocked: overlay\n',
    );
  } finally {
    await daemon.stop();
  }
  expect(JSON.parse(await readFile(actionLogPath, 'utf8'))).toMatchObject({
    note: 'Toast (com.kakao.talk, TOAST)',
  });
});

it('counts a visible window with an unknown header as blocking', () => {
  const windows = visibleWindows(
    '  Window #0 Window{a1b2c3 EdgePanel}:\n    package=com.samsung.android.app.cocktailbarservice\n    isVisible=true',
  );
  expect(windows).toEqual([
    {
      title: 'unparsed window',
      packageName: 'com.samsung.android.app.cocktailbarservice',
      windowType: undefined,
    },
  ]);
  expect(windowsBlockingCapture(windows, new Set(['app.speely.diary']))).toHaveLength(1);
});

it('reads the installed and enabled keyboards from adb output', () => {
  expect(inputMethodIds(`${ownerKeyboard}\n${adbKeyboard}\nsome warning line\n`)).toEqual([
    ownerKeyboard,
    adbKeyboard,
  ]);
  expect(enabledInputMethods(`${ownerKeyboard};1234:${adbKeyboard}\n`)).toEqual([
    ownerKeyboard,
    adbKeyboard,
  ]);
  expect(enabledInputMethods('null\n')).toEqual([]);
});

it('reads the SMS grant and notification access from adb output', () => {
  const dumpsys =
    '    runtime permissions:\n      android.permission.POST_NOTIFICATIONS: granted=true, flags=[ USER_SET ]\n      android.permission.RECEIVE_SMS: granted=false, flags=[ USER_SET ]\n';
  expect(isPermissionGranted(dumpsys, 'android.permission.RECEIVE_SMS')).toBe(false);
  expect(
    isPermissionGranted(
      dumpsys.replace('RECEIVE_SMS: granted=false', 'RECEIVE_SMS: granted=true'),
      'android.permission.RECEIVE_SMS',
    ),
  ).toBe(true);
  expect(
    hasNotificationListener(
      'com.kakao.talk/.Listener:app.speely.diary/app.speely.diary.CaptureListener',
      'app.speely.diary',
    ),
  ).toBe(true);
  expect(hasNotificationListener('com.kakao.talk/.Listener', 'app.speely.diary')).toBe(false);
  expect(hasNotificationListener('null', 'app.speely.diary')).toBe(false);
});

const stagingRoute: PhoneRoute = {
  type: 'built-in-origin',
  origin: 'https://staging.speely.app',
  buildInstructions: acceptanceBuildInstructions('https://staging.speely.app'),
};

it('holds every typed email address to the test domain against staging, and lets any text through locally', async () => {
  const workspace = await blindWorkspace();
  const logDirectory = await scratchDirectory('speely-daemon-log-');
  const driver = fakeDriver();
  const daemon = await startPhoneDaemon({
    socketPath: workspace.socketPath,
    actionLogPath: join(logDirectory, 'actions.jsonl'),
    driver,
    scrubError: message => message,
    typingPolicy: { type: 'emails-at', domain: 'resend.dev' },
  });
  try {
    daemon.open();
    expect((await phone(workspace, 'type', 'jimin@gmail.com')).output).toBe(
      '[step 1] refused: blocked: in this session email addresses must end in @resend.dev, typed whole, and no other host names\n',
    );
    expect((await phone(workspace, 'type', 'a@resend.dev,', 'b@RESEND.DEV.co')).code).toBe(1);
    expect((await phone(workspace, 'type', 'delivered+me@resend.dev.')).code).toBe(0);
    expect((await phone(workspace, 'type', '스타벅스', '4,500원')).code).toBe(0);
    // An address typed in pieces, each piece harmless alone.
    for (const piece of ['kim@', '@gmail.com', 'gmail.com', '.co.kr', 'kim@resend.dev@x'])
      expect((await phone(workspace, 'type', piece)).code).toBe(1);
    // Typed over a selection, a harmless word turns the field's address into a real one: the field is cleared.
    driver.field.texts = ['a@gmail'];
    expect((await phone(workspace, 'type', 'gmail')).output).toContain('the field was cleared');
    expect(driver.field.texts).toEqual(['']);
    driver.field.texts = ['delivered+me@resend.dev 합성 상점'];
    expect((await phone(workspace, 'tap', '10', '10')).code).toBe(0);
    // A field that cannot be read leaves the action done, with the gap noted harness-side; the next one checks again.
    driver.field.unreadable = true;
    expect((await phone(workspace, 'tap', '10', '10')).code).toBe(0);
    expect(daemon.actions().at(-1)).toMatchObject({
      outcome: 'done',
      note: "Speely's fields not checked: the page went away",
    });
    // Until the field is read again, no tap may submit it.
    expect((await phone(workspace, 'tap', '10', '10')).output).toBe(
      '[step 13] refused: blocked: the field you typed in could not be checked, so this tap was not sent; try again in a moment\n',
    );
    driver.field.unreadable = false;
    expect((await phone(workspace, 'tap', '10', '10')).code).toBe(0);
    // A refused field that will not clear closes the phone: the address must not be submitted.
    driver.field.texts = ['kim@gmail.dev'];
    driver.field.uncleared = true;
    expect((await phone(workspace, 'type', 'x')).code).toBe(1);
    expect(daemon.harnessErrors()).toEqual([
      'a field holding an address outside the test domain could not be cleared: the field is gone',
    ]);
    expect((await phone(workspace, 'tap', '10', '10')).code).toBe(1);
  } finally {
    await daemon.stop();
  }
  expect(driver.performed).toEqual([
    '3:type',
    '4:type',
    '10:type',
    'clear:0',
    '11:tap',
    '12:tap',
    '14:tap',
    '15:type',
  ]);
  expect(
    typingRefusal({ action: 'type', text: 'jimin@gmail.com' }, { type: 'any-text' }),
  ).toBeUndefined();
});

it('clears every field on the page that holds an off-domain address, not only the first', async () => {
  const workspace = await blindWorkspace();
  const logDirectory = await scratchDirectory('speely-daemon-log-');
  const driver = fakeDriver();
  const daemon = await startPhoneDaemon({
    socketPath: workspace.socketPath,
    actionLogPath: join(logDirectory, 'actions.jsonl'),
    driver,
    scrubError: message => message,
    typingPolicy: { type: 'emails-at', domain: 'resend.dev' },
  });
  try {
    daemon.open();
    driver.field.texts = ['합성 지민', 'kim@gmail.dev', 'delivered+me@resend.dev', 'lee@naver.com'];
    expect((await phone(workspace, 'tap', '500', '1800')).output).toContain(
      'the field was cleared',
    );
  } finally {
    await daemon.stop();
  }
  expect(driver.field.texts).toEqual(['합성 지민', '', 'delivered+me@resend.dev', '']);
  expect(driver.performed).toEqual(['1:tap', 'clear:1', 'clear:3']);
});

it('holds a tap that could submit a field no check has read, until Speely itself is read', async () => {
  const workspace = await blindWorkspace();
  const logDirectory = await scratchDirectory('speely-daemon-log-');
  const driver = fakeDriver();
  const daemon = await startPhoneDaemon({
    socketPath: workspace.socketPath,
    actionLogPath: join(logDirectory, 'actions.jsonl'),
    driver,
    scrubError: message => message,
    typingPolicy: { type: 'emails-at', domain: 'resend.dev' },
  });
  try {
    daemon.open();
    driver.field.unreadable = true;
    expect((await phone(workspace, 'type', 'x')).code).toBe(0);
    // Away from Speely nothing of it is read, so leaving and coming back does not count as a check.
    driver.field.unreadable = false;
    driver.field.notInFront = true;
    driver.field.texts = ['kim@gmail.dev'];
    expect((await phone(workspace, 'home')).code).toBe(0);
    expect((await phone(workspace, 'tap', '10', '10')).code).toBe(0);
    expect((await phone(workspace, 'open')).code).toBe(0);
    driver.field.notInFront = false;
    expect((await phone(workspace, 'tap', '500', '1800')).output).toContain(
      'the field was cleared',
    );
    expect(driver.field.texts).toEqual(['']);
    // A field that will not clear before a tap closes the phone; the tap is never sent.
    driver.field.unreadable = true;
    expect((await phone(workspace, 'type', 'y')).code).toBe(0);
    driver.field.unreadable = false;
    driver.field.texts = ['kim@gmail.dev'];
    driver.field.uncleared = true;
    expect((await phone(workspace, 'tap', '500', '1800')).code).toBe(1);
    expect(daemon.harnessErrors()).toHaveLength(1);
  } finally {
    await daemon.stop();
  }
  expect(driver.performed).toEqual(['1:type', '2:home', '3:tap', '4:open', 'clear:0', '6:type']);
});

it('hands the agent ready staging accounts and the address rule, or lets it sign up freely locally', () => {
  const options = { budgetMinutes: 30, maxTurns: 200, fixtures, phoneFolderLabel: 'Download' };
  const staging = blindBrief({
    ...options,
    accounts: {
      type: 'provided',
      accounts: [{ name: '합성 지민', email: 'delivered+blind-1@resend.dev', password: 'pw-1' }],
      emailDomain: 'resend.dev',
    },
  });
  expect(staging).toContain('합성 지민: `delivered+blind-1@resend.dev`, password `pw-1`');
  expect(staging).toContain('must end in `@resend.dev`');
  expect(staging).not.toContain('no mail is');
  const local = blindBrief({ ...options, accounts: { type: 'sign-up-freely' } });
  expect(local).toContain('no mail is\n  sent');
  expect(local).not.toContain('## Your accounts');
  expect(`${staging}${local}`).not.toMatch(/staging|8797|4183|resend\.com|api\//i);
});

it('caps the agent in dollars and reports what it cost, or that the cap stopped it', async () => {
  const workspace = await blindWorkspace();
  const plan = planAgentLaunch({
    workspace,
    model: 'claude-sonnet-5-5',
    agentHome: '/tmp/h',
    settingsPath: '/tmp/h/settings.json',
    repoRoot,
    hostEnvironment: { ANTHROPIC_API_KEY: 'k', PATH: '/usr/bin' },
    maxBudgetUsd: 12.5,
  });
  expect(plan.args[plan.args.indexOf('--max-budget-usd') + 1]).toBe('12.5');

  const directory = await scratchDirectory('speely-agent-run-');
  const agentPrinting = async (result: unknown, exitCode: number) =>
    runBlindAgent({
      plan: {
        command: process.execPath,
        args: [
          '-e',
          `console.log(${JSON.stringify(JSON.stringify(cleanInit))}); console.log(${JSON.stringify(JSON.stringify(result))}); process.exit(${exitCode})`,
        ],
        env: {},
        cwd: workspace.directory,
      },
      transcriptPath: join(directory, 'transcript.jsonl'),
      stderrPath: join(directory, 'stderr.log'),
      expectation,
      onVerdict: async () => {},
      budgetMs: 60000,
      maxTurns: 10,
      signal: new AbortController().signal,
    });
  expect(
    await agentPrinting({ type: 'result', subtype: 'success', total_cost_usd: 3.25 }, 0),
  ).toEqual({ type: 'finished', turns: 0, costUsd: 3.25 });
  expect(
    await agentPrinting(
      { type: 'result', subtype: 'error_max_budget_usd', total_cost_usd: 12.51 },
      1,
    ),
  ).toEqual({ type: 'stopped', reason: 'budget-usd', turns: 0, costUsd: 12.51 });
});

it("admits only a phone holding the deployment's own build against staging, naming how to build it", async () => {
  const directory = await scratchDirectory('speely-fake-adb-');
  const { adbPath, callsPath } = await fakeAdb(directory, 'http://127.0.0.1:4183');
  await expect(
    admitPhone({ adbPath, requestedSerial: undefined, route: stagingRoute }),
  ).rejects.toThrow(/built for http:\/\/127\.0\.0\.1:4183[\s\S]*acceptance-android\.ts/);
  expect(await readFile(callsPath, 'utf8')).not.toMatch(/reverse|monkey|svc|input/);
});

it('leaves the adb reverse mapping alone against staging: recorded, airplane mode and restore', async () => {
  const reportsRoot = await scratchDirectory('speely-reports-');
  const reportDirectory = join(reportsRoot, 'session-a');
  await mkdir(reportDirectory);
  const recorded = readablePhone();
  const { apiRoute } = await recordPhoneBeforeSession({
    adb: recorded,
    reportDirectory,
    route: stagingRoute,
  });
  expect(apiRoute).toEqual({ type: 'built-in-origin' });
  expect(recorded.calls.filter(call => call.startsWith('reverse'))).toEqual([]);

  const { driver, calls } = await bracketedCaptureDriver({
    windowsBefore: speelyOnScreen,
    windowsAfter: speelyOnScreen,
    route: stagingRoute,
  });
  await driver.perform({ action: 'airplane', mode: 'on' }, 1);
  await driver.perform({ action: 'airplane', mode: 'off' }, 2);
  expect(calls).toEqual([
    'shell cmd connectivity airplane-mode enable',
    'shell cmd connectivity airplane-mode disable',
  ]);

  const restored = recordingAdb('<map>\n    <boolean name="enabled" value="false" />\n</map>');
  await restorePhoneFromPlan(restored, {
    serial: 'R3CX20RKAED',
    facts,
    keyboard: {
      ownerKeyboard: 'com.samsung.android.honeyboard/.service.HoneyBoardService',
      sessionKeyboard: 'com.android.adbkeyboard/.AdbIME',
      sessionKeyboardWasEnabled: false,
    },
    apiRoute: { type: 'built-in-origin' },
  });
  expect(restored.calls.filter(call => call.startsWith('reverse'))).toEqual([]);
});

it('runs teardown steps in reverse, every one of them, so what was set up last is undone first', async () => {
  const teardown = createTeardown();
  const ran: string[] = [];
  teardown.defer('staging accounts', async () => {
    ran.push('staging accounts');
  });
  teardown.defer('phone restore', async () => {
    ran.push('phone restore');
    throw new Error('adb went away');
  });
  teardown.defer('screen recording', async () => {
    ran.push('screen recording');
  });
  expect(await teardown.run()).toEqual([{ label: 'phone restore', message: 'adb went away' }]);
  expect(ran).toEqual(['screen recording', 'phone restore', 'staging accounts']);
});
