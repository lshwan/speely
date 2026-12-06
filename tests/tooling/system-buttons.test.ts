import { describe, expect, it } from 'vitest';
import {
  describePermissionDialog,
  failedUiDumpOutput,
  findSystemButton,
  type SystemButton,
} from '../acceptance/helpers/system-buttons';

const dialogPackage = 'com.android.permissioncontroller';

function permissionDump(allowButton: { resourceId: string; text: string }): string {
  return `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="app.speely.diary" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,2340]">
<node index="0" text="합성 화면 글" resource-id="" class="android.view.View" package="app.speely.diary" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,200]" />
</node>
<node index="1" text="알림 속 개인 문자" resource-id="" class="android.widget.TextView" package="com.android.systemui" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,100]" />
<node index="2" text="" resource-id="" class="android.widget.LinearLayout" package="${dialogPackage}" content-desc="" clickable="false" enabled="true" bounds="[30,1440][1050,2170]">
<node index="0" text="Speely에서 SMS 메시지를 전송하고 보도록 허용하시겠습니까?" resource-id="${dialogPackage}:id/permission_message" class="android.widget.TextView" package="${dialogPackage}" content-desc="" clickable="false" enabled="true" bounds="[100,1640][980,1760]" />
<node index="1" text="${allowButton.text}" resource-id="${allowButton.resourceId}" class="android.widget.Button" package="${dialogPackage}" content-desc="" clickable="true" enabled="true" bounds="[100,1820][980,1930]" />
<node index="2" text="허용 안함" resource-id="${dialogPackage}:id/permission_deny_button" class="android.widget.Button" package="${dialogPackage}" content-desc="" clickable="true" enabled="true" bounds="[100,1960][980,2070]" />
</node>
</hierarchy>`;
}

const allowButtons: readonly SystemButton[] = [
  {
    by: 'resource-id',
    resourceId: /^com\.(google\.)?android\.permissioncontroller:id\/permission_allow_button$/,
  },
  { by: 'label', packageName: /permissioncontroller$/, text: /^허용$/ },
];

const uiautomatorError = 'ERROR: could not get idle state.\n';

describe('findSystemButton', () => {
  it("taps the centre of the button the dialog's resource id names", () => {
    const dump = permissionDump({
      resourceId: `${dialogPackage}:id/permission_allow_button`,
      text: '허용',
    });
    expect(findSystemButton(dump, allowButtons)).toEqual({ type: 'found', x: 540, y: 1875 });
  });

  it("falls back to the dialog's exact label when One UI shows no such id, never '허용 안함'", () => {
    const dump = permissionDump({ resourceId: '', text: '허용' });
    expect(findSystemButton(dump, allowButtons)).toEqual({ type: 'found', x: 540, y: 1875 });
  });

  it('says when no alternative is on screen', () => {
    const dump = permissionDump({ resourceId: '', text: '항상 허용' });
    expect(findSystemButton(dump, allowButtons)).toEqual({ type: 'absent' });
  });

  it("reports uiautomator's own output, not an empty screen, when the dump is not a hierarchy", () => {
    expect(findSystemButton(uiautomatorError, allowButtons)).toEqual({
      type: 'unreadable',
      firstLine: 'ERROR: could not get idle state.',
    });
  });
});

describe('describePermissionDialog', () => {
  it("lists every package on screen and only the dialog's own elements, with their ids and exact texts", () => {
    const dump = permissionDump({ resourceId: '', text: '허용&#160;' });
    expect(describePermissionDialog(dump).split('\n')).toEqual([
      'packages on screen: app.speely.diary, com.android.systemui, com.android.permissioncontroller',
      '[100,1640][980,1760] TextView "Speely에서 SMS 메시지를 전송하고 보도록 허용하시겠습니까?" id=com.android.permissioncontroller:id/permission_message',
      '[100,1820][980,1930] Button "허용 " clickable',
      '[100,1960][980,2070] Button "허용 안함" id=com.android.permissioncontroller:id/permission_deny_button clickable',
    ]);
  });

  it('says when no permission dialog is on screen', () => {
    const dump = permissionDump({ resourceId: '', text: '허용' }).replaceAll(
      dialogPackage,
      'com.example.other',
    );
    expect(describePermissionDialog(dump).split('\n')).toEqual([
      'packages on screen: app.speely.diary, com.android.systemui, com.example.other',
      'no permission dialog element in the dump',
    ]);
  });

  it('calls an unreadable dump unreadable, with what uiautomator printed', () => {
    expect(describePermissionDialog(uiautomatorError)).toBe(
      'uiautomator dump unreadable, not an empty screen: ERROR: could not get idle state.',
    );
  });
});

describe('failedUiDumpOutput', () => {
  it("keeps what uiautomator printed when adb exits non-zero, not adb's command line", () => {
    const killed = Object.assign(
      new Error('Command failed: adb -s serial exec-out uiautomator dump /dev/tty\n'),
      { stdout: 'Killed\n', stderr: '', code: 137 },
    );
    expect(describePermissionDialog(failedUiDumpOutput(killed))).toBe(
      'uiautomator dump unreadable, not an empty screen: Killed',
    );
  });

  it("falls back to stderr, then to the error's message", () => {
    expect(
      failedUiDumpOutput(Object.assign(new Error('x'), { stdout: '', stderr: 'no device' })),
    ).toBe('no device');
    expect(failedUiDumpOutput(new Error('spawn adb ENOENT'))).toBe('spawn adb ENOENT');
  });
});
