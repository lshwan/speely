import { chromium, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const b = await chromium.connectOverCDP('http://127.0.0.1:9227');

const db = new DatabaseSync('.cache/physical-beta.sqlite', { readOnly: true });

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

  const before = JSON.parse(await readFile('reports/s24-sign-before.json', 'utf8'));

  await expect(p.locator('.draft')).toHaveCount(60);
  expect(await snapshot()).toBe(before.sha256);

  const input = p.getByRole('textbox', { name: '카드 사용 원문', exact: true });
  const restore = p.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true });

  try {
    const results = [];

    for (const spec of [
      { id: 'sample-a', header: 2, merchant: 8, amount: 10, negative: false, count: 81 },
      { id: 'sample-a', header: 2, merchant: 8, amount: 10, negative: true, count: 3 },
      { id: 'sample-b', header: 28, merchant: 1, amount: 2, negative: false, count: 60 },
    ]) {
      const cells = JSON.parse(
        await readFile(`.cache/private-card-samples/${spec.id}-cells.json`, 'utf8'),
      ) as string[][];
      const raw = cells
        .map(row => row.map(v => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(','))
        .join('\n');

      console.log({ sample: spec.id, negative: spec.negative, stage: 'open' });
      await input.fill(raw);
      await input.blur();
      await p.getByRole('button', { name: '표 구조 확인', exact: true }).click();

      await expect(p.getByRole('combobox', { name: '열 제목이 있는 행', exact: true })).toHaveValue(
        String(spec.header),
      );

      // Private samples never go to Jev: choose the columns from the known layout.
      await p
        .getByRole('combobox', { name: '가맹점 열', exact: true })
        .selectOption(String(spec.merchant + 1));
      await p
        .getByRole('combobox', { name: '이용금액 열', exact: true })
        .selectOption(String(spec.amount + 1));
      await p.getByRole('combobox', { name: '거래 날짜 열', exact: true }).selectOption('1');

      console.log({ stage: 'configure' });
      await p.getByLabel('연도가 없는 날짜에 적용할 연도', { exact: true }).fill('2026');

      await p.getByLabel('이 표의 카드사', { exact: true }).fill('평가용 미확인');
      await p.getByLabel('가맹점 이름으로 Jev 분류 제안 받기', { exact: true }).uncheck();

      if (spec.id === 'sample-a')
        await p
          .getByLabel('금액 부호별 행 선택', { exact: true })
          .selectOption(spec.negative ? 'negative' : 'positive');
      else
        await p
          .getByRole('button', { name: '날짜·금액을 읽을 수 있는 행 선택', exact: true })
          .click();

      await p
        .getByRole('combobox', { name: '선택한 행의 거래 종류', exact: true })
        .selectOption(spec.negative ? 'refund' : 'purchase');
      await p
        .getByLabel('선택·제외한 행, 이용금액, 날짜, 원화 및 거래 종류·할부개월을 확인했습니다.', {
          exact: true,
        })
        .check();

      console.log({ stage: 'preview' });
      await p.getByRole('button', { name: '선택한 행으로 거래 미리보기', exact: true }).click();

      await expect(p.locator('.draft')).toHaveCount(spec.count);
      await expect(
        p.locator('.draft').first().getByRole('textbox', { name: '카드사', exact: true }),
      ).toHaveValue('평가용 미확인');

      const actual = await p.locator('.draft').evaluateAll(rows =>
        rows.map(row => ({
          merchant: row.querySelector<HTMLInputElement>('label input:not([type])')!.value,
          amount: Number(row.querySelector<HTMLInputElement>('input[type=number]')!.value),
          date: row.querySelector<HTMLInputElement>('input[type=date]')!.value,
        })),
      );

      const expected = cells.slice(spec.header + 1).flatMap(row => {
        const merchant = String(row[spec.merchant] ?? '').trim(),
          amount = String(row[spec.amount] ?? '').trim(),
          date = String(row[0] ?? '').trim();

        if (
          !merchant ||
          !/^\d{1,4}[./-]\d{1,2}(?:[./-]\d{1,2})?\.?$/.test(date) ||
          !/^-?[\d,]+$/.test(amount) ||
          amount.startsWith('-') !== spec.negative
        )
          return [];

        const parts = date.replace(/\.$/, '').split(/[./-]/);
        if (parts.length === 2) parts.unshift('2026');

        return [
          {
            merchant,
            amount: Math.abs(Number(amount.replaceAll(',', ''))),
            date: parts.map((v, i) => (i ? v.padStart(2, '0') : v)).join('-'),
          },
        ];
      });

      if (expected.length !== spec.count || JSON.stringify(actual) !== JSON.stringify(expected))
        throw Error('Private preview fields mismatch');

      results.push({ sample: spec.id, negative: spec.negative, rows: spec.count, matched: true });

      p.once('dialog', dialog => dialog.accept());
      await restore.click();
      await expect(p.locator('.draft')).toHaveCount(60);
      expect(await snapshot()).toBe(before.sha256);
    }

    await expect(p.locator('.draft')).toHaveCount(60);
    expect(await snapshot()).toBe(before.sha256);

    expect(
      createHash('sha256')
        .update(JSON.stringify(db.prepare('SELECT * FROM transactions ORDER BY id').all()))
        .digest('hex'),
    ).toBe(before.ledgerSha256);
    await expect(restore).toBeVisible();

    await writeFile(
      'reports/s24-private-table-prefix-ui.json',
      JSON.stringify(
        {
          at: new Date().toISOString(),
          passed: true,
          results,
          rows: 60,
          sha256: before.sha256,
          ledgerSha256: before.ledgerSha256,
          scope:
            'Physical S24 UI: pasted decoded private tables, columns chosen from the known layout, positive/negative row confirmation and full preview equality. User-specified year, issuer placeholder and kind. No file picker, Jev or registration. Original 60-row draft restored.',
        },
        null,
        2,
      ) + '\n',
    );

    console.log('S24 private table previews passed; original 60-row preview restored.');
  } catch (error) {
    if (
      !(await p.getByRole('button', { name: '가져오기 초안 이어 쓰기', exact: true }).isVisible())
    )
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
