import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { physicalDeviceSerial } from '../android/physical-device';
import { hasAgentLogin } from './agent-launch';
import { sessionAdb } from './android-phone-setup';
import { isSessionKeyboardInstalled } from './session-keyboard';

const execFileAsync = promisify(execFile);

const commandTimeoutMs = 30000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

async function phoneProblems(adbPath: string, requestedSerial: string): Promise<string[]> {
  let serial: string;
  try {
    const devices = (await execFileAsync(adbPath, ['devices'], { timeout: commandTimeoutMs }))
      .stdout;
    serial = physicalDeviceSerial(devices, requestedSerial);
  } catch (error) {
    return [`The test phone ${requestedSerial} is not attached: ${errorMessage(error)}`];
  }
  if (await isSessionKeyboardInstalled(sessionAdb(adbPath, serial))) return [];
  return [
    `ADB Keyboard (com.android.adbkeyboard/.AdbIME) is not installed on ${serial}: the blind session types through it so nothing of the owner's keyboard reaches a screenshot, and it never installs anything on the phone. Install it once by hand (https://github.com/senzhk/ADBKeyBoard).`,
  ];
}

/**
 * What a blind session would refuse, checked without changing anything: the agent's login, the claude CLI, the
 * test phone and its session keyboard. A run checks these before it creates anything billable.
 */
export async function blindSessionPrerequisiteProblems(options: {
  hostEnvironment: Readonly<Record<string, string | undefined>>;
  adbPath: string;
  requestedSerial: string;
}): Promise<string[]> {
  const login = hasAgentLogin(options.hostEnvironment)
    ? []
    : [
        'The blind agent runs with a fresh home, so it cannot use your keychain login: export CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) or ANTHROPIC_API_KEY.',
      ];
  const cli = await execFileAsync('claude', ['--version'], { timeout: commandTimeoutMs }).then(
    () => [],
    (error: unknown) => [`The claude CLI does not run here: ${errorMessage(error)}`],
  );
  return [...login, ...cli, ...(await phoneProblems(options.adbPath, options.requestedSerial))];
}
