/** Readers for adb output the session acts on; pure, so they run on synthetic text. */

export type ReverseMapping = { device: string; host: string };

/** Every mapping `adb reverse --list` prints, as `tcp:<port>` pairs. */
export function reverseMappings(reverseListOutput: string): ReverseMapping[] {
  return reverseListOutput.split(/\r?\n/).flatMap(line => {
    const [, device, host] = line.trim().split(/\s+/);
    return device && host ? [{ device, host }] : [];
  });
}

/** The package of the activity in front, from `dumpsys activity activities`. */
export function foregroundPackage(dumpsysActivitiesOutput: string): string | undefined {
  return /(?:topResumedActivity|mResumedActivity)[=:]\s*ActivityRecord\{\S+ u\d+ ([\w.]+)\//.exec(
    dumpsysActivitiesOutput,
  )?.[1];
}

/** The screen size apps draw at, from `wm size`: the override when one is set. */
export function screenSize(
  wmSizeOutput: string,
): { widthPx: number; heightPx: number } | undefined {
  const size =
    /Override size: (\d+)x(\d+)/.exec(wmSizeOutput) ??
    /Physical size: (\d+)x(\d+)/.exec(wmSizeOutput);
  return size ? { widthPx: Number(size[1]), heightPx: Number(size[2]) } : undefined;
}

export type FoldStates =
  { type: 'foldable'; foldedId: number; unfoldedId: number } | { type: 'unsupported' };

type DeviceState = { id: number; name: string };

/** Every state `cmd device_state print-states` lists, its name upper-cased. */
export function listedDeviceStates(printStatesOutput: string): ReadonlyArray<DeviceState> {
  return [...printStatesOutput.matchAll(/identifier=(\d+),\s*name='([^']+)'/g)].map(
    ([, id, name]) => ({
      id: Number(id),
      name: name.toUpperCase(),
    }),
  );
}

/** The folded and fully open states from `cmd device_state print-states`; a phone without both cannot fold. */
export function foldStates(printStatesOutput: string): FoldStates {
  const states = listedDeviceStates(printStatesOutput);
  const folded = states.find(
    state => /CLOSE|FOLDED/.test(state.name) && !/HALF|UNFOLD/.test(state.name),
  );
  const unfolded = states.find(
    state => /OPEN|UNFOLD/.test(state.name) && !/HALF|CLOSE/.test(state.name),
  );
  return folded && unfolded
    ? { type: 'foldable', foldedId: folded.id, unfoldedId: unfolded.id }
    : { type: 'unsupported' };
}

/** Whether `dumpsys package` lists a runtime permission as granted to the package. */
export function isPermissionGranted(dumpsysPackageOutput: string, permission: string): boolean {
  return dumpsysPackageOutput
    .split(/\r?\n/)
    .some(line => line.trim().startsWith(`${permission}: granted=true`));
}

/** Whether `settings get secure enabled_notification_listeners` names one of the package's components. */
export function hasNotificationListener(listenersSetting: string, packageName: string): boolean {
  return listenersSetting
    .split(':')
    .some(component => component.trim().split('/')[0] === packageName);
}

/** Whether an Android setting read with `settings get` is on; `null` (never set) counts as off. */
export function isSettingOn(settingsGetOutput: string): boolean {
  const setting = settingsGetOutput.trim();
  return setting !== '' && setting !== '0' && setting !== 'null';
}

/** The input method ids `ime list -a -s` prints, one per line. */
export function inputMethodIds(imeListOutput: string): string[] {
  return imeListOutput
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => /^[\w.]+\/[\w.$]+$/.test(line));
}

/** The ids in `settings get secure enabled_input_methods`: colon-separated, each with optional `;subtype` ids. */
export function enabledInputMethods(enabledSetting: string): string[] {
  return enabledSetting
    .trim()
    .split(':')
    .map(entry => entry.split(';')[0] ?? '')
    .filter(id => id !== '' && id !== 'null');
}

/** A window `dumpsys window windows` reports as visible. */
export type VisibleWindow = {
  title: string;
  packageName: string | undefined;
  windowType: string | undefined;
};

/** The visible windows in `dumpsys window windows`; empty when the output has none it can read. */
export function visibleWindows(dumpsysWindowOutput: string): VisibleWindow[] {
  return dumpsysWindowOutput
    .split(/^\s*Window #\d+ /m)
    .slice(1)
    .flatMap(block => {
      if (!/^\s*isVisible=true\b/m.test(block)) return [];
      // A header in an unknown shape still counts as a window, judged by its package instead of skipped.
      const title = /^Window\{\S+ u\d+ ([^}]*)\}/.exec(block)?.[1] ?? 'unparsed window';
      return [
        {
          title,
          packageName: /\bpackage=(\S+)/.exec(block)?.[1],
          windowType: /\bty=(\w+)/.exec(block)?.[1],
        },
      ];
    });
}

const xmlEntities: Readonly<Record<string, string>> = Object.freeze({
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
});

function decodeXml(text: string): string {
  return text
    .replaceAll(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replaceAll(/&(amp|lt|gt|quot|apos);/g, entity => xmlEntities[entity] ?? entity);
}

function attributesOf(tag: string): Map<string, string> {
  return new Map(
    [...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, text]) => [name, decodeXml(text)]),
  );
}

/**
 * The elements of a `uiautomator dump` that belong to the given packages, one line each:
 * bounds, class, text, description, id and whether it reacts to a tap. Other apps' windows are dropped.
 */
export function screenElements(uiDumpXml: string, packages: ReadonlySet<string>): string[] {
  return [...uiDumpXml.matchAll(/<node\b[^>]*>/g)].flatMap(([tag]) => {
    const attributes = attributesOf(tag);
    if (!packages.has(attributes.get('package') ?? '')) return [];
    const text = attributes.get('text') ?? '';
    const description = attributes.get('content-desc') ?? '';
    const clickable = attributes.get('clickable') === 'true';
    if (!text && !description && !clickable) return [];
    const parts = [
      attributes.get('bounds') ?? '',
      (attributes.get('class') ?? '').split('.').at(-1) ?? '',
      text ? JSON.stringify(text) : '',
      description ? `desc=${JSON.stringify(description)}` : '',
      attributes.get('resource-id') ? `id=${attributes.get('resource-id')}` : '',
      clickable ? 'clickable' : '',
      attributes.get('checked') === 'true' ? 'checked' : '',
      attributes.get('enabled') === 'false' ? 'disabled' : '',
    ];
    return [parts.filter(Boolean).join(' ')];
  });
}

/** One element of a `uiautomator dump`: who owns it, what it says and where it is on screen. */
export type ScreenNode = {
  packageName: string;
  resourceId: string;
  text: string;
  bounds: { left: number; top: number; right: number; bottom: number } | undefined;
};

const boundsPattern = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/;

function parseBounds(bounds: string): ScreenNode['bounds'] {
  const match = boundsPattern.exec(bounds);
  if (!match) return undefined;
  const [, left, top, right, bottom] = match.map(Number);
  return { left, top, right, bottom };
}

/** Every element of a `uiautomator dump`, in screen order. */
export function screenNodes(uiDumpXml: string): ScreenNode[] {
  return [...uiDumpXml.matchAll(/<node\b[^>]*>/g)].map(([tag]) => {
    const attributes = attributesOf(tag);
    return {
      packageName: attributes.get('package') ?? '',
      resourceId: attributes.get('resource-id') ?? '',
      text: attributes.get('text') ?? '',
      bounds: parseBounds(attributes.get('bounds') ?? ''),
    };
  });
}

/** The packages that own an element of a `uiautomator dump`, each once, in screen order. */
export function screenPackages(uiDumpXml: string): string[] {
  const packages = screenNodes(uiDumpXml).map(node => node.packageName);
  return [...new Set(packages.filter(Boolean))];
}

/** Characters `adb shell input text` can carry through the phone's shell without quoting. */
const shellSafeText = /^[A-Za-z0-9 .,@_-]+$/;

/** `input text` arguments for plain ASCII, or undefined when the text needs a real keyboard. */
export function shellInputText(text: string): string | undefined {
  return shellSafeText.test(text) ? text.replaceAll(' ', '%s') : undefined;
}

/** Every text and description of a `uiautomator dump`'s elements that belong to the given packages. */
export function screenLabels(uiDumpXml: string, packages: ReadonlySet<string>): string[] {
  return [...uiDumpXml.matchAll(/<node\b[^>]*>/g)].flatMap(([tag]) => {
    const attributes = attributesOf(tag);
    if (!packages.has(attributes.get('package') ?? '')) return [];
    return [attributes.get('text') ?? '', attributes.get('content-desc') ?? ''].filter(
      label => label.trim() !== '',
    );
  });
}
