export type RunAdb = (...args: string[]) => Promise<{ stdout: string }>;
export type ApiRedirect = { restore: () => Promise<void> };

export const speelyPackage = 'app.speely.diary';
const captureConfigPath = 'shared_prefs/speely_capture_config.xml';

/** The one attached physical phone, or the serial named explicitly; never an emulator. */
export function physicalDeviceSerial(adbDevicesOutput: string, requestedSerial?: string): string {
  const ready = adbDevicesOutput
    .split(/\r?\n/)
    .slice(1)
    .map(line => line.trim().split(/\s+/))
    .filter(([serial, state]) => serial && state === 'device')
    .map(([serial]) => serial);
  const physical = ready.filter(serial => !serial.startsWith('emulator-'));

  if (requestedSerial) {
    if (!physical.includes(requestedSerial))
      throw new Error(`Physical device ${requestedSerial} is not attached and authorized`);
    return requestedSerial;
  }

  if (physical.length !== 1)
    throw new Error(
      `Expected exactly one attached physical device, found ${physical.length}; set SPEELY_PHYSICAL_SERIAL`,
    );
  return physical[0];
}

/** Emulator hardware names (Android Emulator, older goldfish images, Genymotion), for devices attached over TCP. */
export function isEmulatorHardware(hardware: string): boolean {
  return /^(ranchu|goldfish|vbox86)$/.test(hardware.trim());
}

/** An emulator attached over TCP has an ip:port serial, so the serial alone does not rule it out. */
export async function assertPhysicalHardware(runAdb: RunAdb): Promise<void> {
  const hardware = (await runAdb('shell', 'getprop', 'ro.hardware')).stdout;
  if (isEmulatorHardware(hardware))
    throw new Error(
      `The admitted device reports emulator hardware ${hardware.trim()}; device tests run only on a physical phone`,
    );
}

/** SMS/notification capture writes the owner's pending messages to a store that an owner change clears. */
export function isCaptureEnabled(captureConfigXml: string): boolean {
  return /<boolean\s+name="enabled"\s+value="true"\s*\/>/.test(captureConfigXml);
}

/** The physical display `screencap -d` should capture: the one that is on, when the phone has several (a folding phone). */
export function screenDisplayId(dumpsysDisplayOutput: string): string | undefined {
  const displays = [
    ...dumpsysDisplayOutput.matchAll(
      /DisplayDeviceInfo\{.*?uniqueId="local:(\d+)".*?, state (\w+),/g,
    ),
  ].map(([, id, state]) => ({ id, state }));
  if (displays.length < 2) return undefined;
  return (displays.find(display => display.state === 'ON') ?? displays[0]).id;
}

/** What a failed adb command printed, from the stdout/stderr that execFile attaches to its error. */
export function failedCommandOutput(error: unknown): string {
  if (!error || typeof error !== 'object') return '';

  const stdout = 'stdout' in error ? String(error.stdout) : '';
  const stderr = 'stderr' in error ? String(error.stderr) : '';
  return `${stdout}\n${stderr}`;
}

export async function assertCaptureIdle(runAdb: RunAdb): Promise<void> {
  let config: string;
  try {
    config = (await runAdb('shell', 'run-as', speelyPackage, 'cat', captureConfigPath)).stdout;
  } catch (error) {
    // A debug install that never configured capture has no preferences file yet.
    if (failedCommandOutput(error).includes('No such file or directory')) return;
    throw new Error(
      'Cannot read the installed app capture settings; a debuggable Speely build is required',
      { cause: error },
    );
  }
  if (isCaptureEnabled(config))
    throw new Error(
      'SMS/notification capture is on for the installed app; turn it off before running device tests',
    );
}

/** The existing host target behind a device port, read from `adb reverse --list`. */
export function reverseTarget(reverseListOutput: string, devicePort: number): string | undefined {
  for (const line of reverseListOutput.split(/\r?\n/)) {
    const [, device, host] = line.trim().split(/\s+/);
    if (device === `tcp:${devicePort}`) return host;
  }
  return undefined;
}

export type ApiRedirectOptions = {
  devicePort: number;
  serverPort: number;
  /** Host ports only a run killed before teardown could have left mapped; restore treats them as the live port. Defaults to serverPort. */
  leftoverPorts?: ReadonlyArray<number>;
  /** When set, restore maps to this host port instead of the previous mapping, and leftoverPorts is unused: a redirect inside a run returns to the run's server, never the live one. */
  restorePort?: number;
};

/** The mapping to put back: what was there, or the live port when that is a killed run's leftover. */
export function restoreTarget({
  existing,
  devicePort,
  leftoverPorts,
}: {
  existing: string | undefined;
  devicePort: number;
  leftoverPorts: ReadonlyArray<number>;
}): string | undefined {
  // Restoring a killed run's own mapping would strand the app on a dead port.
  const isLeftover = leftoverPorts.some(port => existing === `tcp:${port}`);
  return isLeftover ? `tcp:${devicePort}` : existing;
}

/** Point the app's baked-in API port at a test server; restore puts back the previous mapping, or restorePort when given. */
export async function redirectApi(
  runAdb: RunAdb,
  { devicePort, serverPort, leftoverPorts = [serverPort], restorePort }: ApiRedirectOptions,
): Promise<ApiRedirect> {
  const existing = reverseTarget((await runAdb('reverse', '--list')).stdout, devicePort);
  const previous =
    restorePort === undefined
      ? restoreTarget({ existing, devicePort, leftoverPorts })
      : `tcp:${restorePort}`;
  await runAdb('reverse', `tcp:${devicePort}`, `tcp:${serverPort}`);
  return {
    restore: async () => {
      if (previous) await runAdb('reverse', `tcp:${devicePort}`, previous);
      else await runAdb('reverse', '--remove', `tcp:${devicePort}`);
    },
  };
}
