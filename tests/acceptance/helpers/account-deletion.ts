import type { Locator } from '@playwright/test';
import { openSettingsSection, type SyntheticAccount } from '../../device/helpers/account-screens';
import type { Device } from '../../device/helpers/devices';

/** An open app checks for a deletion made elsewhere every 30 seconds. */
export const remoteErasureCheckMs = 45000;

function deletionPanel(device: Device): Locator {
  return device.page().getByRole('region', { name: '계정 탈퇴', exact: true });
}

export async function previewDeletion(device: Device): Promise<Locator> {
  await openSettingsSection(device, '계정 탈퇴');
  const panel = deletionPanel(device);
  await device.press(panel.getByRole('button', { name: '탈퇴 전 삭제 내용 확인', exact: true }));
  return panel;
}

export async function confirmDeletion(device: Device, account: SyntheticAccount): Promise<void> {
  const panel = deletionPanel(device);
  await panel.getByLabel('탈퇴 확인 비밀번호', { exact: true }).fill(account.password);
  await device.press(
    panel.getByRole('checkbox', {
      name: '내 거래 삭제와 공유 합계 변경을 확인했습니다.',
      exact: true,
    }),
  );
  await device.press(panel.getByRole('button', { name: '계정과 데이터 삭제', exact: true }));
}
