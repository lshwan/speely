import type { SessionAdb } from './android-phone-setup';
import { enabledInputMethods, inputMethodIds } from './android-readings';

/**
 * Keyboards a session may switch to: no clipboard strip, no learned or contact suggestions, nothing of the
 * owner's on screen. ADB Keyboard draws only a one-line status bar.
 */
export const sessionKeyboards: ReadonlyArray<string> = Object.freeze([
  'com.android.adbkeyboard/.AdbIME',
]);

export type SessionKeyboard = {
  /** The session keyboard's package, whose window the screen checks allow. */
  packageName: string;
  /** Puts the owner's keyboard back, and disables the session one if the session enabled it. */
  restore: () => Promise<void>;
};

async function secureSetting(adb: SessionAdb, key: string): Promise<string> {
  return (await adb.run('shell', 'settings', 'get', 'secure', key)).stdout.trim();
}

async function assertDefaultKeyboard(adb: SessionAdb, expected: string): Promise<void> {
  const current = await secureSetting(adb, 'default_input_method');
  if (current !== expected)
    throw new Error(`The phone's keyboard is ${current}, expected ${expected}`);
}

/**
 * Switches the phone to a session keyboard for the whole session, so the owner's keyboard (its clipboard
 * strip, learned words) never reaches a screenshot. Refuses when no session keyboard is installed.
 */
export async function switchToSessionKeyboard(adb: SessionAdb): Promise<SessionKeyboard> {
  const ownerKeyboard = await secureSetting(adb, 'default_input_method');
  if (ownerKeyboard === '' || ownerKeyboard === 'null')
    throw new Error(`Cannot read the keyboard on ${adb.serial}, so it could not be put back`);
  const installed = inputMethodIds((await adb.run('shell', 'ime', 'list', '-a', '-s')).stdout);
  const sessionKeyboard = sessionKeyboards.find(id => installed.includes(id));
  if (sessionKeyboard === undefined)
    throw new Error(
      `No session keyboard on ${adb.serial}: install ADB Keyboard (${sessionKeyboards.join(', ')}) before a session, so the owner's keyboard and its clipboard stay off screen`,
    );
  const wasEnabled = enabledInputMethods(
    await secureSetting(adb, 'enabled_input_methods'),
  ).includes(sessionKeyboard);
  const restore = async () => {
    await adb.run('shell', 'ime', 'set', ownerKeyboard);
    if (!wasEnabled) await adb.run('shell', 'ime', 'disable', sessionKeyboard);
    await assertDefaultKeyboard(adb, ownerKeyboard);
  };
  try {
    if (!wasEnabled) await adb.run('shell', 'ime', 'enable', sessionKeyboard);
    await adb.run('shell', 'ime', 'set', sessionKeyboard);
    await assertDefaultKeyboard(adb, sessionKeyboard);
  } catch (error) {
    await restore();
    throw error;
  }
  return { packageName: sessionKeyboard.split('/')[0] ?? sessionKeyboard, restore };
}
