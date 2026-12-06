import { describe, expect, it } from 'vitest';
import { describePermissionDialog } from '../acceptance/helpers/permission-dialog-dump';

const dump = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="app.speely.diary" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,2340]">
<node index="0" text="합성 화면 글" resource-id="" class="android.view.View" package="app.speely.diary" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,200]" />
</node>
<node index="1" text="" resource-id="" class="android.widget.FrameLayout" package="com.android.systemui" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,100]">
<node index="0" text="알림 속 개인 문자" resource-id="" class="android.widget.TextView" package="com.android.systemui" content-desc="" clickable="false" enabled="true" bounds="[0,0][1080,100]" />
</node>
<node index="2" text="" resource-id="" class="android.widget.LinearLayout" package="com.android.permissioncontroller" content-desc="" clickable="false" enabled="true" bounds="[30,1440][1050,2170]">
<node index="0" text="Speely에서 SMS 메시지를 전송하고 보도록 허용하시겠습니까?" resource-id="com.android.permissioncontroller:id/permission_message" class="android.widget.TextView" package="com.android.permissioncontroller" content-desc="" clickable="false" enabled="true" bounds="[100,1640][980,1760]" />
<node index="1" text="허용&#160;" resource-id="com.android.permissioncontroller:id/permission_allow_foreground_only_button" class="android.widget.Button" package="com.android.permissioncontroller" content-desc="" clickable="true" enabled="true" bounds="[100,1820][980,1930]" />
</node>
</hierarchy>`;

describe('describePermissionDialog', () => {
  it("lists every package on screen and only the dialog's own elements, with their ids and exact texts", () => {
    expect(describePermissionDialog(dump).split('\n')).toEqual([
      'packages on screen: app.speely.diary, com.android.systemui, com.android.permissioncontroller',
      '[100,1640][980,1760] TextView "Speely에서 SMS 메시지를 전송하고 보도록 허용하시겠습니까?" id=com.android.permissioncontroller:id/permission_message',
      '[100,1820][980,1930] Button "허용 " id=com.android.permissioncontroller:id/permission_allow_foreground_only_button clickable',
    ]);
  });

  it('says when no permission dialog is on screen', () => {
    const appOnly = dump.replaceAll('com.android.permissioncontroller', 'com.example.other');
    expect(describePermissionDialog(appOnly).split('\n')).toEqual([
      'packages on screen: app.speely.diary, com.android.systemui, com.example.other',
      'no permission dialog element in the dump',
    ]);
  });
});
