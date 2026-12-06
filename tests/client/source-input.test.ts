import { expect, test } from 'vitest';
import type { CapturedRecord } from '../../app/native/capture';
import {
  importSourceOf,
  initialSourceInput,
  isTableReviewOpen,
  issuerInputPathOf,
  pastedInput,
  readFileInput,
  restoredDraftInput,
  selectedFilePartInput,
  sourceText,
  withTableReview,
} from '../../app/import/source-input';

const capture: CapturedRecord = {
  id: 'capture-1',
  source: 'sms',
  sourceId: 'sms-1',
  raw: '[Web발신] 테스트카드 12,000원 승인 테스트상점',
  receivedAt: 0,
};

const parts = [
  { id: 'part-1', text: '첫 묶음' },
  { id: 'part-2', text: '둘째 묶음' },
];

test('a capture is read as its own source and never opens the table review', () => {
  const input = initialSourceInput(capture);

  expect(sourceText(input)).toBe(capture.raw);
  expect(importSourceOf(input)).toBe('sms');
  expect(isTableReviewOpen(withTableReview(input, true))).toBe(false);
});

test('without a capture the dialog starts on empty pasted text', () => {
  const input = initialSourceInput(undefined);

  expect(sourceText(input)).toBe('');
  expect(importSourceOf(input)).toBe('paste');
  expect(isTableReviewOpen(input)).toBe(false);
});

test('pasting closes the table review and drops the file parts', () => {
  const fromFile = readFileInput(parts, true);
  const pasted = pastedInput('붙여넣은 내역');

  expect(isTableReviewOpen(fromFile)).toBe(true);
  expect(pasted).toEqual({ type: 'paste', raw: '붙여넣은 내역', tableReview: false });
});

test('a spreadsheet split into parts starts on the first, with the picker and table review', () => {
  const input = readFileInput(parts, true);

  expect(input).toEqual({
    type: 'file',
    raw: '첫 묶음',
    tableReview: true,
    fileParts: { parts, table: true, selectedIndex: 0 },
  });
});

test('a file in one part shows no part picker', () => {
  expect(readFileInput(parts.slice(0, 1), false)).toEqual({
    type: 'file',
    raw: '첫 묶음',
    tableReview: false,
    fileParts: null,
  });
});

test('choosing another part reads its text and reopens the table review for a spreadsheet', () => {
  const closed = withTableReview(readFileInput(parts, true), false);
  const second = selectedFilePartInput(closed, 1);

  expect(second).toEqual({
    type: 'file',
    raw: '둘째 묶음',
    tableReview: true,
    fileParts: { parts, table: true, selectedIndex: 1 },
  });
});

test('a part that does not exist, or a source without parts, changes nothing', () => {
  expect(selectedFilePartInput(readFileInput(parts, false), 5)).toBeUndefined();
  expect(selectedFilePartInput(pastedInput('내역'), 0)).toBeUndefined();
  expect(selectedFilePartInput(initialSourceInput(capture), 0)).toBeUndefined();
});

test('a restored draft keeps its source and table review, without file parts', () => {
  expect(
    restoredDraftInput({ raw: '보관한 내역', source: 'file', drafts: [], tableReview: true }),
  ).toEqual({ type: 'file', raw: '보관한 내역', tableReview: true, fileParts: null });
  expect(restoredDraftInput({ raw: '보관한 내역', source: 'paste', drafts: [] })).toEqual({
    type: 'paste',
    raw: '보관한 내역',
    tableReview: false,
  });
});

test('toggling the table review keeps the file parts', () => {
  const input = withTableReview(readFileInput(parts, false), true);

  expect(input).toMatchObject({
    tableReview: true,
    fileParts: { parts, table: false, selectedIndex: 0 },
  });
  expect(importSourceOf(input)).toBe('file');
});

test('the issuer status follows the input in use: capture channel, file, or pasted table', () => {
  const notification: CapturedRecord = { ...capture, source: 'notification' };

  expect(issuerInputPathOf(initialSourceInput(capture))).toBe('sms');
  expect(issuerInputPathOf(initialSourceInput(notification))).toBe('notification');
  expect(issuerInputPathOf(pastedInput('삼성카드\t식당\t9000원'))).toBe('table');
  expect(issuerInputPathOf(readFileInput(parts, false))).toBe('file');
});

test('table review shows no issuer status, since the eval never scores column suggestion', () => {
  expect(issuerInputPathOf(readFileInput(parts, true))).toBeNull();
  expect(
    issuerInputPathOf(withTableReview(pastedInput('삼성카드\t식당\t9000원'), true)),
  ).toBeNull();
});
