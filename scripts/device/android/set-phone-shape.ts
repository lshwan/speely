import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { deviceAdb, listAdbDevices } from '../../../tests/device/helpers/adb';
import { phoneAdbPath } from '../../../tests/acceptance/helpers/phone-settings';
import { assertPhysicalHardware, physicalDeviceSerial } from './physical-device';
import {
  currentShape,
  describeReading,
  ensureShape,
  foldSupport,
  phoneShapes,
  readDeviceStates,
  releaseShape,
  type PhoneShape,
} from './phone-shape';

// The shape the staging phone step runs a pass in, on the phone SPEELY_PHYSICAL_SERIAL names:
//   npx tsx scripts/device/android/set-phone-shape.ts fold-support
//   npx tsx scripts/device/android/set-phone-shape.ts ensure folded|unfolded [--operator-timeout-seconds N]
//   npx tsx scripts/device/android/set-phone-shape.ts check folded|unfolded
//   npx tsx scripts/device/android/set-phone-shape.ts release
// fold-support prints one-shape for a phone whose listed device states hold no fold, foldable for one with a
// fold or no device-state service, and exits 1 when the listing names no state; ensure asks the phone for the
// shape over adb, then the operator, and exits 1 unless the display confirms it in time; check exits 1 unless
// the phone is still in it; release hands the fold back to the hinge.

const defaultOperatorTimeoutSeconds = 300;
const settleMs = 15000;
const pollMs = 2000;

const usage =
  'Usage: set-phone-shape.ts fold-support | ensure|check folded|unfolded [--operator-timeout-seconds N] | release';

const { positionals, values: options } = parseArgs({
  allowPositionals: true,
  options: { 'operator-timeout-seconds': { type: 'string' } },
  strict: true,
});
const [command, requestedShape] = positionals;
const operatorTimeoutSeconds = Number(
  options['operator-timeout-seconds'] ?? defaultOperatorTimeoutSeconds,
);
if (!Number.isInteger(operatorTimeoutSeconds) || operatorTimeoutSeconds <= 0)
  throw new Error(`--operator-timeout-seconds must be a positive whole number. ${usage}`);

function parseShape(name: string | undefined): PhoneShape {
  const shape = phoneShapes.find(candidate => candidate === name);
  if (shape === undefined) throw new Error(usage);
  return shape;
}

const requestedSerial = process.env.SPEELY_PHYSICAL_SERIAL;
if (!requestedSerial) throw new Error('SPEELY_PHYSICAL_SERIAL names no test phone');
const adbPath = phoneAdbPath(process.env);
const adb = deviceAdb(
  adbPath,
  physicalDeviceSerial(await listAdbDevices(adbPath), requestedSerial),
);
await assertPhysicalHardware(adb.run);

switch (command) {
  case 'fold-support': {
    const support = foldSupport(await readDeviceStates(adb.run));
    if (support === 'unknown')
      throw new Error(
        `phone: ${adb.serial} answered device_state print-states with no device state, so whether it folds is unknown`,
      );
    process.stdout.write(`${support}\n`);
    break;
  }
  case 'ensure': {
    const shape = parseShape(requestedShape);
    const outcome = await ensureShape({
      runAdb: adb.run,
      serial: adb.serial,
      shape,
      settleMs,
      operatorTimeoutMs: operatorTimeoutSeconds * 1000,
      pollMs,
      sleep: durationMs => delay(durationMs),
      now: () => Date.now(),
      say: line => process.stdout.write(`${line}\n`),
    });
    if (outcome.type === 'timed-out')
      throw new Error(
        `phone: ${adb.serial} was not ${shape} within ${String(operatorTimeoutSeconds)}s (it reports ${describeReading(outcome.last)}); no ${shape} case ran`,
      );
    process.stdout.write(
      `phone: ${adb.serial} confirmed ${describeReading(outcome.reading)}, ${outcome.by === 'already' ? 'as it was' : `set by ${outcome.by}`}\n`,
    );
    break;
  }
  case 'check': {
    const shape = parseShape(requestedShape);
    const reading = await currentShape(adb.run);
    if (reading.type !== 'confirmed' || reading.shape !== shape)
      throw new Error(
        `phone: the ${shape} pass ended with ${adb.serial} reporting ${describeReading(reading)}; the pass did not run wholly ${shape}`,
      );
    process.stdout.write(`phone: ${adb.serial} still ${describeReading(reading)}\n`);
    break;
  }
  case 'release':
    await releaseShape(adb.run);
    break;
  default:
    throw new Error(usage);
}
