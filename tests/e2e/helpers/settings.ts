import { expect, type Page } from '@playwright/test';
import { openAppPage } from './ledger-views';

/** The settings index rows, each named as the sub-screen it opens. */
export type SettingsSectionName =
  | '비밀번호 변경'
  | '이메일 인증'
  | '함께 쓰는 카테고리'
  | '나의 분류 규칙'
  | '소비 패턴 개선 참여'
  | '계정 탈퇴';

/** Open settings, then the sub-screen behind one of its rows. */
export async function openSettingsSection(page: Page, name: SettingsSectionName): Promise<void> {
  await openAppPage(page, 'settings');
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

/** Back from a sub-screen to the settings index. */
export async function backToSettingsIndex(page: Page): Promise<void> {
  await page.getByRole('button', { name: '설정 목록으로 돌아가기', exact: true }).click();
  await expect(page.getByRole('button', { name: '계정 탈퇴', exact: true })).toBeVisible();
}
