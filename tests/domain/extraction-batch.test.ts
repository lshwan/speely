import { expect, it } from 'vitest';
import {
  extractionSections,
  extractionInputs,
  extractSections,
} from '../../domain/extraction/extraction-batch';

it('partitions without removing, repeating or changing source characters', () => {
  for (const raw of [
    '\n\n  삼성\r\n승인\r\n\r\n신한\n취소\n\n  ',
    '가'.repeat(250) + '\n' + '나'.repeat(400) + '\n' + '다'.repeat(500),
    Array.from({ length: 30 }, (_, day) => `${day}일\t표 내역 ${'가'.repeat(40)}`).join('\n'),
  ]) {
    const sections = extractionSections(raw);

    expect(sections.join('')).toBe(raw);
    expect(sections.every(section => section.trim().length > 0)).toBe(true);
  }
});

it('retains original column order and labels for every copied table row, including repeated payments', async () => {
  const header = '이용금액\t가맹점\t이용일시\t카드\t구분\r\n';
  const row = '5,000원\t다정카페\t2026-09-09 12:30\t삼성카드\t승인\r\n';
  const raw = header + row.repeat(16);
  const inputs = extractionInputs(raw);

  expect(raw.length).toBeGreaterThan(600);
  expect(inputs).toHaveLength(16);
  expect(inputs.every(input => input === header + row)).toBe(true);

  const extractedRows = await extractSections(raw, async () => [{ amount: 5000 }]);

  expect(extractedRows).toHaveLength(16);
  expect(extractedRows.reduce((sum, extracted) => sum + extracted.amount, 0)).toBe(80000);
  expect(extractedRows[14]).toMatchObject({
    sourceExcerpt: header + row,
    sectionIndex: 15,
    sectionCount: 16,
  });
});

it('keeps adjacent notifications separate from table context and validates table limits before reading', async () => {
  const header = '날짜\t가맹점\t금액\n';
  const row = '2026-09-09\t식당\t9000원\n';
  expect(extractionInputs('앞 문자\n\n' + header + row + '\n뒤 문자')).toEqual([
    '앞 문자\n\n',
    header + row,
    '뒤 문자',
  ]);
  expect(extractionInputs('삼성카드\t식당\t9000원\n신한카드\t카페\t5000원')).toHaveLength(1);

  const tableWithEmptyCells = '날짜\t금액\t비고\n2026-09-09\t9000원\t\n2026-09-10\t5000원\t';
  expect(extractionInputs(tableWithEmptyCells)).toEqual([
    '날짜\t금액\t비고\n2026-09-09\t9000원\t\n',
    '날짜\t금액\t비고\n2026-09-10\t5000원\t',
  ]);

  let readCount = 0;
  await expect(
    extractSections(header + row.repeat(41), async () => {
      readCount++;
      return [];
    }),
  ).rejects.toThrow('40묶음');

  expect(readCount).toBe(0);
});

it('preserves a short multiline notification as one section', () => {
  const raw = '삼성카드\n승인\n9,000원\n시험식당\n2026-09-08 12:30\n일시불';
  expect(extractionSections(raw)).toEqual([raw]);
});

it('rejects oversized indivisible lines and excessive sections before inference', () => {
  expect(() => extractionSections('가'.repeat(601))).toThrow('줄바꿈');
  expect(() => extractionSections(Array(42).fill('내역').join('\n\n'))).toThrow('40묶음');
});

it('runs sequentially, attaches exact provenance and returns no partial success', async () => {
  const calls: string[] = [];
  const raw = '첫 내역\n\n다음 내역';

  const extractedRows = await extractSections(raw, async section => {
    calls.push(section);
    return [{ merchant: section.trim() }];
  });

  expect(calls).toEqual(['첫 내역\n\n', '다음 내역']);
  expect(extractedRows.map(extracted => extracted.sourceExcerpt).join('')).toBe(raw);
  expect(extractedRows.map(extracted => extracted.sectionIndex)).toEqual([1, 2]);

  await expect(
    extractSections(raw, async section => (section.startsWith('첫') ? [{ amount: 5000 }] : [])),
  ).rejects.toThrow('2/2번째');
});

it('keeps exact CSV header and quoted multiline record together for every model input', () => {
  const header = '날짜,가맹점,금액,비고\r\n';
  const row = '2026-09-09,"카페, 산책","5,000원","첫 줄\r\n둘째 줄 ""메모"""\r\n';
  expect(extractionInputs(header + row.repeat(12))).toEqual(Array(12).fill(header + row));
});

it('rejects structurally broken CSV and CSV job limits before any model call', async () => {
  const header = '날짜,가맹점,금액\n';
  let readCount = 0;

  for (const raw of [
    header + '2026-09-09,"미닫힌 이름,5000원',
    header + '2026-09-09,식당,5000원,추가 열',
  ]) {
    await expect(
      extractSections(raw, async () => {
        readCount++;
        return [];
      }),
    ).rejects.toThrow('CSV');
  }

  await expect(
    extractSections(header + '2026-09-09,식당,5000원\n'.repeat(41), async () => {
      readCount++;
      return [];
    }),
  ).rejects.toThrow('40묶음');

  expect(readCount).toBe(0);
});

it('failure metadata identifies the exact section without attaching its source', async () => {
  const raw = '첫 내역\n\n비공개 실패 원문';
  let readCount = 0;
  const readFirstSectionOnly = async () => {
    readCount++;
    return readCount === 1 ? [{ amount: 1 }] : [];
  };

  const failure: unknown = await extractSections(raw, readFirstSectionOnly).catch(
    (error: unknown) => error,
  );

  expect(failure).toMatchObject({
    name: 'ExtractionSectionError',
    sectionIndex: 2,
    sectionCount: 2,
  });
  expect(JSON.stringify(failure)).not.toContain('비공개 실패 원문');
});
