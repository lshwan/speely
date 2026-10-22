import { statSync } from 'node:fs';
import { join } from 'node:path';
import { modelDirectory, modelFileName } from '../../../server/model/model-downloads';
import { speelyPackage } from '../../../scripts/device/android/physical-device';
import type { DeviceAdb } from './adb';

/** Set to 1 to run the on-device design spec: it downloads the real model to the phone and asks the real Jev. */
const deviceModelOptIn = 'SPEELY_DEVICE_MODEL';

export const deviceModelSpecFile = 'on-device-design.spec.ts';

// Matches NativeModelFilesPlugin.SIZE; the phone rejects any other file after downloading all of it.
export const deviceModelSizeBytes = 639_446_688;

// Relative to the app's private directory, as NativeModelFilesPlugin.target() names it.
const installedModelPath = 'files/speely-models/extractor-v1.gguf';

/** Unset or empty runs the default suite; any value other than 1 is a mistake to report, not to ignore. */
export function isDeviceModelRunRequested(environment: NodeJS.ProcessEnv): boolean {
  const requested = environment[deviceModelOptIn];
  if (requested === undefined || requested === '') return false;
  if (requested !== '1')
    throw new Error(`${deviceModelOptIn} must be 1 to run the on-device design spec, or unset`);
  return true;
}

function modelFileSizeBytes(path: string): number | undefined {
  try {
    return statSync(path).size;
  } catch {
    // A missing file is reported by the caller with the path to fix.
    return undefined;
  }
}

/** Fail the run before it starts when the opted-in spec could not pass: no model for the server, or no Jev key. */
export function assertDeviceModelPrerequisites(environment: NodeJS.ProcessEnv): void {
  const modelPath = join(modelDirectory, modelFileName);
  if (modelFileSizeBytes(modelPath) !== deviceModelSizeBytes)
    throw new Error(
      `${deviceModelOptIn}=1 needs the ${deviceModelSizeBytes}-byte model at ${modelPath}, where the suite server serves it`,
    );
  if (!environment.TYPESAFE_API_KEY)
    throw new Error(
      `${deviceModelOptIn}=1 needs TYPESAFE_API_KEY in the environment: the design guard and review ask the real Jev`,
    );
}

/** Remove the installed model and any partial download, so the app has to download it again. */
export async function removeInstalledModel(adb: DeviceAdb): Promise<void> {
  await adb.run(
    'shell',
    'run-as',
    speelyPackage,
    'rm',
    '-f',
    installedModelPath,
    `${installedModelPath}.part`,
  );
}

/** The installed model's size on the phone, or undefined when there is none. */
export async function installedModelSizeBytes(adb: DeviceAdb): Promise<number | undefined> {
  const missing = 'missing';
  const { stdout } = await adb.run(
    'shell',
    `run-as ${speelyPackage} stat -c %s ${installedModelPath} 2>/dev/null || echo ${missing}`,
  );
  const answer = stdout.trim();
  return answer === missing ? undefined : Number(answer);
}
