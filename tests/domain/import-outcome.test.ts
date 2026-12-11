import { expect, it } from 'vitest';
import type { TransactionSaveResult } from '../../domain/contracts';
import { awaitingReviewCount, importOutcomeNotice } from '../../domain/import-outcome';

const inserted = (classification: 'suggested' | 'confirmed'): TransactionSaveResult => ({
  duplicate: false,
  transaction: { classification },
});
const linkedDuplicate: TransactionSaveResult = {
  duplicate: true,
  transaction: { classification: 'suggested' },
};

it('counts only new rows the server left suggested as waiting in 분류 확인함', () => {
  expect(awaitingReviewCount([inserted('suggested'), inserted('confirmed'), linkedDuplicate])).toBe(
    1,
  );
  expect(awaitingReviewCount([inserted('confirmed')])).toBe(0);
});

it('does not point at 분류 확인함 when nothing waits there', () => {
  expect(importOutcomeNotice({ inserted: 1, duplicates: 0, awaitingReview: 0 })).toBe(
    '소비를 장부에 기록했어요.',
  );
  expect(importOutcomeNotice({ inserted: 0, duplicates: 2, awaitingReview: 0 })).toBe(
    '새 소비 0건을 등록하고 중복 2건은 기존 기록에 연결했어요.',
  );
});

it('points at 분류 확인함 when saved rows wait there', () => {
  expect(importOutcomeNotice({ inserted: 3, duplicates: 0, awaitingReview: 3 })).toBe(
    '소비를 가져왔어요. 분류 확인함에서 확인하세요.',
  );
  expect(importOutcomeNotice({ inserted: 2, duplicates: 1, awaitingReview: 2 })).toBe(
    '새 소비 2건을 등록하고 중복 1건은 기존 기록에 연결했어요. 분류 확인함에서 확인하세요.',
  );
});
