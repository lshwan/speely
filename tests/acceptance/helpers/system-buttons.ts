import {
  screenElements,
  screenNodes,
  screenPackages,
  type ScreenNode,
} from '../../../scripts/device/exploratory/android-readings';

/** A button of Android's own UI, told by its resource id or by its package and exact label. */
export type SystemButton =
  { by: 'resource-id'; resourceId: RegExp } | { by: 'label'; packageName: RegExp; text: RegExp };

export type SystemButtonSearch =
  | { type: 'found'; x: number; y: number }
  | { type: 'absent' }
  | { type: 'unreadable'; firstLine: string };

const permissionDialogPackage = /permissioncontroller$/;
const firstLineLength = 200;

function isButton(node: ScreenNode, button: SystemButton): boolean {
  switch (button.by) {
    case 'resource-id':
      return button.resourceId.test(node.resourceId);
    case 'label':
      return button.packageName.test(node.packageName) && button.text.test(node.text);
    default: {
      const unhandled: never = button;
      return unhandled;
    }
  }
}

function isHierarchy(uiDumpOutput: string): boolean {
  return uiDumpOutput.includes('<hierarchy');
}

function firstLine(uiDumpOutput: string): string {
  const line = uiDumpOutput.split('\n').find(text => text.trim() !== '') ?? '';
  return line.trim().slice(0, firstLineLength) || 'no output';
}

function outputField(error: object, field: 'stdout' | 'stderr'): string {
  const output: unknown = Reflect.get(error, field);
  return typeof output === 'string' ? output.trim() : '';
}

/** What a failed `adb exec-out uiautomator dump` printed: its own output, not adb's command line. */
export function failedUiDumpOutput(error: unknown): string {
  if (typeof error !== 'object' || error === null) return String(error);
  const printed = outputField(error, 'stdout') || outputField(error, 'stderr');
  if (printed) return printed;
  return error instanceof Error ? error.message : 'uiautomator dump failed with no output';
}

/** Where to tap the first alternative a `uiautomator dump` shows, in the order given. */
export function findSystemButton(
  uiDumpOutput: string,
  alternatives: readonly SystemButton[],
): SystemButtonSearch {
  if (!isHierarchy(uiDumpOutput)) return { type: 'unreadable', firstLine: firstLine(uiDumpOutput) };
  const nodes = screenNodes(uiDumpOutput);
  for (const button of alternatives) {
    const bounds = nodes.find(node => node.bounds && isButton(node, button))?.bounds;
    if (bounds)
      return {
        type: 'found',
        x: Math.round((bounds.left + bounds.right) / 2),
        y: Math.round((bounds.top + bounds.bottom) / 2),
      };
  }
  return { type: 'absent' };
}

/**
 * What a `uiautomator dump` shows of Android's permission dialog: the packages on screen, then the
 * dialog's own elements. Other packages' texts stay out, since a notification over the dialog may carry
 * someone's messages.
 */
export function describePermissionDialog(uiDumpOutput: string): string {
  if (!isHierarchy(uiDumpOutput))
    return `uiautomator dump unreadable, not an empty screen: ${firstLine(uiDumpOutput)}`;
  const packages = screenPackages(uiDumpOutput);
  const dialogPackages = new Set(packages.filter(name => permissionDialogPackage.test(name)));
  const elements = screenElements(uiDumpOutput, dialogPackages);
  return [
    `packages on screen: ${packages.join(', ') || 'none'}`,
    ...(elements.length > 0 ? elements : ['no permission dialog element in the dump']),
  ].join('\n');
}

export function describeSystemButton(button: SystemButton): string {
  switch (button.by) {
    case 'resource-id':
      return `resource-id=${String(button.resourceId)}`;
    case 'label':
      return `package=${String(button.packageName)} text=${String(button.text)}`;
    default: {
      const unhandled: never = button;
      return unhandled;
    }
  }
}
