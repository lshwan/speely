import { chromium, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const b = await chromium.connectOverCDP('http://127.0.0.1:9227');

const db = new DatabaseSync('.cache/physical-beta.sqlite', { readOnly: true });

// category_usage counts every Jev request: the card-text read, the stopped category request and its retry.
const requestsAfterStop = 2;

const requestsAfterRetry = 3;

try {
  const p = b
    .contexts()
    .flatMap(c => c.pages())
    .find(p => p.url().startsWith('https://localhost'));
  if (!p) throw Error('App missing');

  const snapshot = async () =>
    createHash('sha256')
      .update(
        JSON.stringify(
          await p.evaluate(() => ({
            raw: document.querySelector('textarea')?.value,
            rows: [...document.querySelectorAll('.draft')].map(r =>
              [...r.querySelectorAll<HTMLInputElement>('input,select')].map(e => ({
                label: e.getAttribute('aria-label'),
                value: e.value,
                type: e.type,
                checked: e.checked,
              })),
            ),
          })),
        ),
      )
      .digest('hex');

  const callsBefore = Number(
    db.prepare('SELECT COALESCE(SUM(requests),0) AS n FROM category_usage').get()!.n,
  );
  const before = JSON.parse(await readFile('reports/s24-sign-before.json', 'utf8'));

  await expect(p.locator('.draft')).toHaveCount(60);
  expect(await snapshot()).toBe(before.sha256);

  const input = p.getByRole('textbox', { name: '카드 사용 원문', exact: true });
  const restore = p.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true });

  try {
    const jev = p.getByRole('checkbox', { name: '읽은 뒤 Jev로 분류 제안 받기', exact: true });

    const originalJev = await jev.isChecked();
    await jev.check();

    await input.fill('삼성카드 승인 5,500원 KRW 스타벅스 2026-09-08 12:30 일시불');
    await input.blur();

    await p.evaluate(() => {
      const state = window as unknown as { speelyStopClicked?: boolean };
      state.speelyStopClicked = false;

      const observer = new MutationObserver(() => {
        const button = [...document.querySelectorAll('button')].find(
          button => button.textContent === '분류 제안 중지',
        );

        if (button) {
          observer.disconnect();
          state.speelyStopClicked = true;
          button.click();
        }
      });

      observer.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => observer.disconnect(), 180000);
    });

    await p.getByRole('button', { name: 'Jev로 내역 읽기', exact: true }).click();
    await expect(p.getByRole('alert')).toContainText('분류 제안을 중지했어요', { timeout: 180000 });
    expect(
      await p.evaluate(
        () => (window as unknown as { speelyStopClicked: boolean }).speelyStopClicked,
      ),
    ).toBe(true);
    await expect(
      p.locator('.draft').getByRole('combobox', { name: '카테고리', exact: true }),
    ).toHaveValue('기타');
    await expect(
      p.getByRole('button', { name: 'Jev로 분류 다시 제안', exact: true }),
    ).toBeEnabled();
    expect(
      Number(db.prepare('SELECT COALESCE(SUM(requests),0) AS n FROM category_usage').get()!.n) -
        callsBefore,
    ).toBe(requestsAfterStop);
    await p.getByRole('button', { name: 'Jev로 분류 다시 제안', exact: true }).click();
    await expect(p.locator('.draft')).toHaveCount(1, { timeout: 180000 });
    await expect(p.getByRole('textbox', { name: '가맹점', exact: true })).toHaveValue('스타벅스');
    await expect(p.getByRole('spinbutton', { name: '금액', exact: true })).toHaveValue('5500');
    await expect(
      p.getByRole('button', { name: '확인한 내역 1건 등록', exact: true }),
    ).toBeEnabled();
    await expect(
      p.locator('.draft').getByRole('combobox', { name: '카테고리', exact: true }),
    ).toHaveValue('카페');

    const callsAfter = Number(
      db.prepare('SELECT COALESCE(SUM(requests),0) AS n FROM category_usage').get()!.n,
    );
    expect(callsAfter - callsBefore).toBe(requestsAfterRetry);

    if (!originalJev) await jev.uncheck();

    p.once('dialog', dialog => dialog.accept());
    await restore.click();

    await expect(p.locator('.draft')).toHaveCount(60);
    expect(await snapshot()).toBe(before.sha256);

    expect(
      createHash('sha256')
        .update(JSON.stringify(db.prepare('SELECT * FROM transactions ORDER BY id').all()))
        .digest('hex'),
    ).toBe(before.ledgerSha256);
    await expect(restore).toBeVisible();

    await writeFile(
      'reports/s24-jev-stop-ui.json',
      JSON.stringify(
        {
          at: new Date().toISOString(),
          passed: true,
          jevRequests: callsAfter - callsBefore,
          category: '카페',
          rows: 60,
          sha256: before.sha256,
          ledgerSha256: before.ledgerSha256,
          scope:
            'Physical S24 UI: live Jev reading and classification; auto-click real stop button on appearance, discard the stopped category response, retry yields cafe, one read and two category requests reserved, original draft restored. No ledger registration.',
        },
        null,
        2,
      ) + '\n',
    );

    console.log('S24 live Jev cancellation and retry passed; original 60 rows restored.');
  } catch (error) {
    if (!(await restore.isVisible()))
      await p.getByRole('button', { name: '소비 가져오기', exact: true }).first().click();

    p.once('dialog', dialog => dialog.accept());
    await restore.click();
    await expect(p.locator('.draft')).toHaveCount(60);
    expect(await snapshot()).toBe(before.sha256);
    throw error;
  }
} finally {
  db.close();
  await b.close();
}
