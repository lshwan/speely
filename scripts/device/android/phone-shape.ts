import {
  foldStates,
  listedDeviceStates,
  screenSize,
  type FoldStates,
} from '../exploratory/android-readings';
import { failedCommandOutput, type RunAdb } from './physical-device';

/** The two screens of a foldable: the narrow cover screen, or the wide inner one. */
export type PhoneShape = 'folded' | 'unfolded';

export const phoneShapes: ReadonlyArray<PhoneShape> = Object.freeze(['folded', 'unfolded']);

export type ShapeReading =
  | { type: 'confirmed'; shape: PhoneShape; widthPx: number; heightPx: number }
  | { type: 'unreadable'; reason: string };

// A cover screen is tall and narrow (Galaxy Fold 720x1680, about 2.3); an inner screen near square (about 1.4).
const coverScreenMinimumAspect = 1.8;
const innerScreenMaximumAspect = 1.6;

/** The shape the phone is in, from the panel `wm size` reports: never from what a run asked for. */
export function readShape(wmSizeOutput: string): ShapeReading {
  // The physical size follows the active panel; an override would stay the same across a fold.
  if (/Override size:/.test(wmSizeOutput))
    return { type: 'unreadable', reason: 'a wm size override hides the active panel' };
  const size = screenSize(wmSizeOutput);
  if (size === undefined || size.widthPx === 0 || size.heightPx === 0)
    return { type: 'unreadable', reason: 'wm size reported no physical size' };
  const aspect = Math.max(size.widthPx, size.heightPx) / Math.min(size.widthPx, size.heightPx);
  const dimensions = { widthPx: size.widthPx, heightPx: size.heightPx };
  if (aspect >= coverScreenMinimumAspect)
    return { type: 'confirmed', shape: 'folded', ...dimensions };
  if (aspect <= innerScreenMaximumAspect)
    return { type: 'confirmed', shape: 'unfolded', ...dimensions };
  return {
    type: 'unreadable',
    reason: `a ${String(size.widthPx)}x${String(size.heightPx)} screen is neither a cover nor an inner screen`,
  };
}

export function describeReading(reading: ShapeReading): string {
  switch (reading.type) {
    case 'confirmed':
      return `${reading.shape} (${String(reading.widthPx)}x${String(reading.heightPx)})`;
    case 'unreadable':
      return `unknown: ${reading.reason}`;
    default: {
      const unhandled: never = reading;
      return unhandled;
    }
  }
}

export async function currentShape(runAdb: RunAdb): Promise<ShapeReading> {
  return readShape((await runAdb('shell', 'wm', 'size')).stdout);
}

type ShapeRequest = { type: 'requested' } | { type: 'unavailable'; reason: string };

const commandOutputLimit = 200;

/** What a failed adb command printed, on one line, for the operator's log. */
function failureLine(error: unknown): string {
  const output = failedCommandOutput(error).replace(/\s+/g, ' ').trim();
  return output === '' ? 'no output' : output.slice(0, commandOutputLimit);
}

const missingDeviceStateService = /Can't find service: device_state/;

/** The fold states the phone lists, that it has no device-state service, or that its listing named no state. */
export type DeviceStatesReading =
  { type: 'listed'; fold: FoldStates } | { type: 'no-service' } | { type: 'no-state-listed' };

export async function readDeviceStates(runAdb: RunAdb): Promise<DeviceStatesReading> {
  try {
    const { stdout } = await runAdb('shell', 'cmd', 'device_state', 'print-states');
    if (listedDeviceStates(stdout).length === 0) return { type: 'no-state-listed' };
    return { type: 'listed', fold: foldStates(stdout) };
  } catch (error) {
    if (missingDeviceStateService.test(failedCommandOutput(error))) return { type: 'no-service' };
    throw error;
  }
}

/** Whether adb can fold the phone: not without the device-state service, nor without a state id to ask for. */
export async function readFoldStates(runAdb: RunAdb): Promise<FoldStates> {
  const reading = await readDeviceStates(runAdb);
  return reading.type === 'listed' ? reading.fold : { type: 'unsupported' };
}

export type FoldSupport = 'foldable' | 'one-shape' | 'unknown';

/**
 * One shape only on positive evidence: listed states, none a fold. Without the service the hinge may still fold
 * the phone, so the operator decides; a listing that names no state proves nothing.
 */
export function foldSupport(reading: DeviceStatesReading): FoldSupport {
  switch (reading.type) {
    case 'listed':
      return reading.fold.type === 'foldable' ? 'foldable' : 'one-shape';
    case 'no-service':
      return 'foldable';
    case 'no-state-listed':
      return 'unknown';
    default: {
      const unhandled: never = reading;
      return unhandled;
    }
  }
}

type StatesListing = { type: 'listed'; output: string } | { type: 'failed'; reason: string };

/** Asks the device-state service for the shape, or says why adb cannot set it. */
async function requestShape(runAdb: RunAdb, shape: PhoneShape): Promise<ShapeRequest> {
  // A phone adb cannot fold is folded by the operator: each failure is reported, never fatal.
  const printStates = await runAdb('shell', 'cmd', 'device_state', 'print-states').then(
    (result): StatesListing => ({ type: 'listed', output: result.stdout }),
    (error: unknown): StatesListing => ({ type: 'failed', reason: failureLine(error) }),
  );
  if (printStates.type === 'failed')
    return {
      type: 'unavailable',
      reason: `device_state print-states failed: ${printStates.reason}`,
    };
  const states = foldStates(printStates.output);
  if (states.type === 'unsupported')
    return { type: 'unavailable', reason: 'the phone lists no folded and unfolded device states' };
  const stateId = String(shape === 'folded' ? states.foldedId : states.unfoldedId);
  return runAdb('shell', 'cmd', 'device_state', 'state', stateId).then(
    (): ShapeRequest => ({ type: 'requested' }),
    (error: unknown): ShapeRequest => ({
      type: 'unavailable',
      reason: `device_state state ${stateId} failed: ${failureLine(error)}`,
    }),
  );
}

/** Hands the fold back to the hinge: an override left behind would ignore the operator's folding. */
export async function releaseShape(runAdb: RunAdb): Promise<void> {
  try {
    await runAdb('shell', 'cmd', 'device_state', 'state', 'reset');
  } catch (error) {
    // A phone without the device-state service holds no override to release.
    if (missingDeviceStateService.test(failedCommandOutput(error))) return;
    throw error;
  }
}

export type ShapeWait = {
  runAdb: RunAdb;
  serial: string;
  shape: PhoneShape;
  /** How long a requested state may take to reach the display. */
  settleMs: number;
  /** How long the operator has to fold or unfold the phone by hand. */
  operatorTimeoutMs: number;
  pollMs: number;
  sleep: (durationMs: number) => Promise<void>;
  now: () => number;
  say: (line: string) => void;
};

type ConfirmedShape = Extract<ShapeReading, { type: 'confirmed' }>;

export type ShapeOutcome =
  | { type: 'confirmed'; reading: ConfirmedShape; by: 'already' | 'adb' | 'operator' }
  | { type: 'timed-out'; last: ShapeReading };

type PollOutcome =
  { type: 'matched'; reading: ConfirmedShape } | { type: 'timed-out'; last: ShapeReading };

function operatorInstruction({ serial, shape, operatorTimeoutMs }: ShapeWait): string {
  const seconds = String(Math.round(operatorTimeoutMs / 1000));
  return shape === 'folded'
    ? `phone: 테스트 폰(${serial})을 접어 바깥 화면으로 두세요. Fold the test phone ${serial} closed so its cover screen is in use; waiting up to ${seconds}s.`
    : `phone: 테스트 폰(${serial})을 끝까지 펼쳐 안쪽 화면으로 두세요. Unfold the test phone ${serial} fully so its inner screen is in use; waiting up to ${seconds}s.`;
}

async function pollForShape(wait: ShapeWait, timeoutMs: number): Promise<PollOutcome> {
  const deadline = wait.now() + timeoutMs;
  for (;;) {
    const last = await currentShape(wait.runAdb);
    if (last.type === 'confirmed' && last.shape === wait.shape)
      return { type: 'matched', reading: last };
    if (wait.now() >= deadline) return { type: 'timed-out', last };
    await wait.sleep(wait.pollMs);
  }
}

/** Puts the phone in the shape, by adb when it can and by the operator otherwise, and confirms it from the display. */
export async function ensureShape(wait: ShapeWait): Promise<ShapeOutcome> {
  const initial = await currentShape(wait.runAdb);
  if (initial.type === 'confirmed' && initial.shape === wait.shape)
    return { type: 'confirmed', reading: initial, by: 'already' };
  wait.say(`phone: the phone reports ${describeReading(initial)}; asking it for ${wait.shape}`);
  const request = await requestShape(wait.runAdb, wait.shape);
  if (request.type === 'requested') {
    const settled = await pollForShape(wait, wait.settleMs);
    if (settled.type === 'matched')
      return { type: 'confirmed', reading: settled.reading, by: 'adb' };
    wait.say(`phone: the display did not follow the requested ${wait.shape} state`);
  } else {
    wait.say(`phone: adb cannot set the shape: ${request.reason}`);
  }
  // An override left by an earlier pass would hold the screen whatever the operator does.
  await releaseShape(wait.runAdb);
  wait.say(operatorInstruction(wait));
  const byHand = await pollForShape(wait, wait.operatorTimeoutMs);
  if (byHand.type === 'matched')
    return { type: 'confirmed', reading: byHand.reading, by: 'operator' };
  return byHand;
}
