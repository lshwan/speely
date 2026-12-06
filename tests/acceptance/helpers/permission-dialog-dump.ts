import {
  screenElements,
  screenPackages,
} from '../../../scripts/device/exploratory/android-readings';

const permissionDialogPackage = /permissioncontroller$/;

/**
 * What a `uiautomator dump` shows of Android's permission dialog: the packages on screen, then the
 * dialog's own elements. Other packages' texts stay out, since a notification over the dialog may carry
 * someone's messages.
 */
export function describePermissionDialog(uiDumpXml: string): string {
  const packages = screenPackages(uiDumpXml);
  const dialogPackages = new Set(packages.filter(name => permissionDialogPackage.test(name)));
  const elements = screenElements(uiDumpXml, dialogPackages);
  return [
    `packages on screen: ${packages.join(', ') || 'none'}`,
    ...(elements.length > 0 ? elements : ['no permission dialog element in the dump']),
  ].join('\n');
}
