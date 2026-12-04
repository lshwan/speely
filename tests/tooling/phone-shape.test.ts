import { describe, expect, it } from 'vitest';
import {
  ensureShape,
  foldSupport,
  readDeviceStates,
  readFoldStates,
  readShape,
  releaseShape,
  type PhoneShape,
  type ShapeWait,
} from '../../scripts/device/android/phone-shape';

// Shape detection and the wait for it, on synthetic adb output: no phone is attached.

const coverScreen = 'Physical size: 720x1680\n';
const innerScreen = 'Physical size: 1536x2152\n';
const printStates = [
  'Supported states: [',
  "  DeviceState{identifier=0, name='CLOSED'},",
  "  DeviceState{identifier=1, name='HALF_OPENED'},",
  "  DeviceState{identifier=2, name='OPENED'},",
  ']',
].join('\n');

describe('reading the phone shape', () => {
  it('reads the narrow cover screen as folded and the wide inner screen as unfolded', () => {
    expect(readShape(coverScreen)).toEqual({
      type: 'confirmed',
      shape: 'folded',
      widthPx: 720,
      heightPx: 1680,
    });
    expect(readShape(innerScreen)).toMatchObject({ type: 'confirmed', shape: 'unfolded' });
  });

  it('reads the same shape whichever way the screen is turned', () => {
    expect(readShape('Physical size: 1680x720\n')).toMatchObject({ shape: 'folded' });
    expect(readShape('Physical size: 2152x1536\n')).toMatchObject({ shape: 'unfolded' });
  });

  it('confirms nothing from a size override, no size, or a screen of neither shape', () => {
    expect(readShape(`${innerScreen}Override size: 720x1680\n`)).toMatchObject({
      type: 'unreadable',
    });
    expect(readShape('error: no devices/emulators found\n')).toMatchObject({
      type: 'unreadable',
    });
    expect(readShape('Physical size: 0x0\n')).toMatchObject({ type: 'unreadable' });
    expect(readShape('Physical size: 1080x1830\n')).toMatchObject({ type: 'unreadable' });
  });
});

// execFile's rejection carries what the command printed.
const missingServiceError = Object.assign(new Error('Command failed: adb shell cmd device_state'), {
  stdout: '',
  stderr: "cmd: Can't find service: device_state\n",
});

type FakePhone = {
  wait: ShapeWait;
  commands: string[];
  said: string[];
};

/** A phone whose screen follows its device state, or only the operator's hands when it ignores adb. */
function fakePhone({
  shape,
  wants,
  deviceStates,
  foldsByHandAfterMs,
  refusedStateIds = [],
}: {
  shape: PhoneShape;
  wants: PhoneShape;
  deviceStates: 'followed' | 'ignored' | 'absent';
  foldsByHandAfterMs?: number;
  refusedStateIds?: ReadonlyArray<string>;
}): FakePhone {
  const commands: string[] = [];
  const said: string[] = [];
  let clockMs = 0;
  let physical = shape;
  let override: PhoneShape | undefined;
  const screens: Record<PhoneShape, string> = { folded: coverScreen, unfolded: innerScreen };
  const wait: ShapeWait = {
    runAdb: async (...args) => {
      const command = args.join(' ');
      commands.push(command);
      if (command === 'shell wm size') return { stdout: screens[override ?? physical] };
      if (deviceStates === 'absent') throw missingServiceError;
      if (command === 'shell cmd device_state print-states') return { stdout: printStates };
      if (refusedStateIds.some(stateId => command === `shell cmd device_state state ${stateId}`))
        throw Object.assign(new Error('Command failed: adb shell cmd device_state state'), {
          stdout: '',
          stderr: 'Security exception: the state request was refused\n',
        });
      if (command === 'shell cmd device_state state reset') override = undefined;
      else if (deviceStates === 'followed')
        override = command.endsWith(' 0') ? 'folded' : 'unfolded';
      return { stdout: '' };
    },
    serial: 'R5SYNTHETIC',
    shape: wants,
    settleMs: 10000,
    operatorTimeoutMs: 60000,
    pollMs: 2000,
    sleep: async durationMs => {
      clockMs += durationMs;
      if (foldsByHandAfterMs !== undefined && clockMs >= foldsByHandAfterMs) physical = wants;
    },
    now: () => clockMs,
    say: line => said.push(line),
  };
  return { wait, commands, said };
}

describe('putting the phone in a shape', () => {
  it('confirms a phone already in the shape without asking anything of it', async () => {
    const phone = fakePhone({ shape: 'folded', wants: 'folded', deviceStates: 'followed' });
    expect(await ensureShape(phone.wait)).toMatchObject({ type: 'confirmed', by: 'already' });
    expect(phone.commands).toEqual(['shell wm size']);
    expect(phone.said).toEqual([]);
  });

  it('asks the device-state service for the shape and confirms it from the display', async () => {
    const phone = fakePhone({ shape: 'folded', wants: 'unfolded', deviceStates: 'followed' });
    expect(await ensureShape(phone.wait)).toMatchObject({
      type: 'confirmed',
      by: 'adb',
      reading: { shape: 'unfolded' },
    });
    expect(phone.commands).toContain('shell cmd device_state state 2');
    expect(phone.commands).not.toContain('shell cmd device_state state reset');
  });

  it('releases an override the display ignored, then asks the operator in Korean and English', async () => {
    const phone = fakePhone({
      shape: 'unfolded',
      wants: 'folded',
      deviceStates: 'ignored',
      foldsByHandAfterMs: 30000,
    });
    expect(await ensureShape(phone.wait)).toMatchObject({ type: 'confirmed', by: 'operator' });
    expect(phone.commands).toContain('shell cmd device_state state reset');
    const instruction = phone.said.at(-1);
    expect(instruction).toContain('테스트 폰(R5SYNTHETIC)을 접어 바깥 화면으로 두세요');
    expect(instruction).toContain('Fold the test phone R5SYNTHETIC closed');
    expect(instruction).toContain('waiting up to 60s');
  });

  it("releases the previous pass's override when adb refuses the next shape, then tells the operator why", async () => {
    const phone = fakePhone({
      shape: 'unfolded',
      wants: 'folded',
      deviceStates: 'followed',
      refusedStateIds: ['2'],
    });
    expect(await ensureShape(phone.wait)).toMatchObject({ type: 'confirmed', by: 'adb' });
    phone.commands.length = 0;
    // The phone lies open under the folded override; once released it shows the inner screen again.
    expect(await ensureShape({ ...phone.wait, shape: 'unfolded' })).toMatchObject({
      type: 'confirmed',
      by: 'operator',
      reading: { shape: 'unfolded' },
    });
    const reset = phone.commands.indexOf('shell cmd device_state state reset');
    expect(phone.commands.indexOf('shell cmd device_state state 2')).toBeLessThan(reset);
    expect(phone.said).toContainEqual(
      'phone: adb cannot set the shape: device_state state 2 failed: Security exception: the state request was refused',
    );
    expect(phone.said.at(-1)).toContain('Unfold the test phone R5SYNTHETIC fully');
  });

  it('asks the operator straight away on a phone without the device-state service', async () => {
    const phone = fakePhone({
      shape: 'folded',
      wants: 'unfolded',
      deviceStates: 'absent',
      foldsByHandAfterMs: 4000,
    });
    expect(await ensureShape(phone.wait)).toMatchObject({ type: 'confirmed', by: 'operator' });
    expect(phone.said.at(-1)).toContain('Unfold the test phone R5SYNTHETIC fully');
  });

  it('gives up after the operator timeout with what the phone last reported', async () => {
    const phone = fakePhone({ shape: 'unfolded', wants: 'folded', deviceStates: 'absent' });
    const outcome = await ensureShape(phone.wait);
    expect(outcome).toEqual({
      type: 'timed-out',
      last: { type: 'confirmed', shape: 'unfolded', widthPx: 1536, heightPx: 2152 },
    });
    const sizeReads = phone.commands.filter(command => command === 'shell wm size').length;
    // One read before asking, then one per poll until 60s have passed.
    expect(sizeReads).toBe(1 + 60000 / 2000 + 1);
  });
});

describe('handing the fold back', () => {
  it('is a no-op on a phone without the device-state service', async () => {
    await expect(
      releaseShape(async () => {
        throw missingServiceError;
      }),
    ).resolves.toBeUndefined();
  });

  it('fails when the reset itself fails, so an override is never silently left on', async () => {
    const lostPhone = Object.assign(new Error('Command failed: adb shell cmd device_state'), {
      stdout: '',
      stderr: "error: device 'R5SYNTHETIC' not found\n",
    });
    await expect(
      releaseShape(async () => {
        throw lostPhone;
      }),
    ).rejects.toBe(lostPhone);
  });
});

describe('whether the phone can fold', () => {
  const printing = (stdout: string) => async () => ({ stdout });
  const oneDefaultState = "Supported states: [ DeviceState{identifier=0, name='DEFAULT'} ]";
  const withoutService = async () => {
    throw missingServiceError;
  };

  it('reads a phone listing folded and fully open states as foldable', async () => {
    const reading = await readDeviceStates(printing(printStates));
    expect(reading).toEqual({
      type: 'listed',
      fold: { type: 'foldable', foldedId: 0, unfoldedId: 2 },
    });
    expect(foldSupport(reading)).toBe('foldable');
  });

  it('gives one shape only to a phone that lists its device states and no fold among them', async () => {
    expect(foldSupport(await readDeviceStates(printing(oneDefaultState)))).toBe('one-shape');
    const unlisted = await readDeviceStates(withoutService);
    expect(unlisted).toEqual({ type: 'no-service' });
    expect(foldSupport(unlisted)).toBe('foldable');
  });

  it('leaves fold support unknown when the listing names no state, empty or unparseable', async () => {
    for (const output of ['', 'Supported states: [\n]\n', 'device_state: unexpected format\n']) {
      const reading = await readDeviceStates(printing(output));
      expect(reading).toEqual({ type: 'no-state-listed' });
      expect(foldSupport(reading)).toBe('unknown');
    }
  });

  it('tells the blind session adb cannot fold a phone without fold states, the service or a listed state', async () => {
    for (const runAdb of [printing(oneDefaultState), withoutService, printing('')])
      expect(await readFoldStates(runAdb)).toEqual({ type: 'unsupported' });
  });

  it('fails when the states cannot be listed for another reason, rather than guessing', async () => {
    const lostPhone = Object.assign(new Error('Command failed: adb shell cmd device_state'), {
      stdout: '',
      stderr: "error: device 'R5SYNTHETIC' not found\n",
    });
    await expect(
      readDeviceStates(async () => {
        throw lostPhone;
      }),
    ).rejects.toBe(lostPhone);
  });
});
