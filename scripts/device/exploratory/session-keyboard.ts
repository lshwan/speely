import { z } from 'zod';
import type { SessionAdb } from './android-phone-setup';
import { enabledInputMethods, inputMethodIds } from './android-readings';

/**
 * Keyboards a session may switch to: no clipboard strip, no learned or contact suggestions, nothing of the
 * owner's on screen. ADB Keyboard draws only a one-line status bar.
 */
const sessionKeyboards: ReadonlyArray<string> = Object.freeze(['com.android.adbkeyboard/.AdbIME']);

// An input method component; anything else (`$` included) the phone's shell could change on the way back.
const keyboardIdPattern = /^[\w.]+\/[\w.]+$/;

/** The owner's keyboard and the session's, saved before the switch so any later run can put them back. */
export const keyboardStateSchema = z
  .object({
    ownerKeyboard: z.string().regex(keyboardIdPattern),
    sessionKeyboard: z.string().regex(keyboardIdPattern),
    sessionKeyboardWasEnabled: z.boolean(),
  })
  .strict();

export type KeyboardState = z.infer<typeof keyboardStateSchema>;

async function secureSetting(adb: SessionAdb, key: string): Promise<string> {
  return (await adb.run('shell', 'settings', 'get', 'secure', key)).stdout.trim();
}

async function assertDefaultKeyboard(adb: SessionAdb, expected: string): Promise<void> {
  const current = await secureSetting(adb, 'default_input_method');
  if (current !== expected)
    throw new Error(`The phone's keyboard is ${current}, expected ${expected}`);
}

/** Reads the owner's keyboard and picks the session one, changing nothing; refuses when no session keyboard is installed. */
export async function readKeyboardState(adb: SessionAdb): Promise<KeyboardState> {
  const ownerKeyboard = await secureSetting(adb, 'default_input_method');
  if (!keyboardIdPattern.test(ownerKeyboard))
    throw new Error(`Cannot read the keyboard on ${adb.serial}, so it could not be put back`);
  if (sessionKeyboards.includes(ownerKeyboard))
    throw new Error(
      `${adb.serial} is still on the session keyboard: an earlier session never put it back; set the owner's keyboard first`,
    );
  const installed = inputMethodIds((await adb.run('shell', 'ime', 'list', '-a', '-s')).stdout);
  const sessionKeyboard = sessionKeyboards.find(id => installed.includes(id));
  if (sessionKeyboard === undefined)
    throw new Error(
      `No session keyboard on ${adb.serial}: install ADB Keyboard (${sessionKeyboards.join(', ')}) before a session, so the owner's keyboard and its clipboard stay off screen`,
    );
  const sessionKeyboardWasEnabled = enabledInputMethods(
    await secureSetting(adb, 'enabled_input_methods'),
  ).includes(sessionKeyboard);
  return { ownerKeyboard, sessionKeyboard, sessionKeyboardWasEnabled };
}

/** Whether a session keyboard is installed; a session refuses a phone without one and never installs it. */
export async function isSessionKeyboardInstalled(adb: SessionAdb): Promise<boolean> {
  const installed = inputMethodIds((await adb.run('shell', 'ime', 'list', '-a', '-s')).stdout);
  return sessionKeyboards.some(id => installed.includes(id));
}

/** The session keyboard's package, whose window the screen checks allow. */
export function sessionKeyboardPackage(state: KeyboardState): string {
  return state.sessionKeyboard.split('/')[0] ?? state.sessionKeyboard;
}

/** Puts the owner's keyboard back, and disables the session one if the session enabled it. */
export async function restoreKeyboard(adb: SessionAdb, state: KeyboardState): Promise<void> {
  await adb.run('shell', 'ime', 'set', state.ownerKeyboard);
  if (!state.sessionKeyboardWasEnabled)
    await adb.run('shell', 'ime', 'disable', state.sessionKeyboard);
  await assertDefaultKeyboard(adb, state.ownerKeyboard);
}

/**
 * Switches the phone to the session keyboard, so the owner's keyboard (its clipboard strip, learned words)
 * never reaches a screenshot. A switch that fails halfway puts the owner's keyboard back before it throws.
 */
export async function switchToSessionKeyboard(
  adb: SessionAdb,
  state: KeyboardState,
): Promise<void> {
  try {
    if (!state.sessionKeyboardWasEnabled)
      await adb.run('shell', 'ime', 'enable', state.sessionKeyboard);
    await adb.run('shell', 'ime', 'set', state.sessionKeyboard);
    await assertDefaultKeyboard(adb, state.sessionKeyboard);
  } catch (error) {
    await restoreKeyboard(adb, state);
    throw error;
  }
}
