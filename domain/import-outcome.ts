import type { TransactionSaveResult } from './contracts';

/** What one sitting of the import sheet saved, as the banner after it reports. */
export type ImportOutcome = { inserted: number; duplicates: number; awaitingReview: number };

/** The saved rows that now wait in 분류 확인함: new rows the server left suggested, not ones a rule confirmed or a duplicate linked. */
export function awaitingReviewCount(results: readonly TransactionSaveResult[]): number {
  return results.filter(
    result => !result.duplicate && result.transaction.classification === 'suggested',
  ).length;
}

function savedNotice(outcome: ImportOutcome): string {
  if (outcome.duplicates > 0) {
    return `새 소비 ${outcome.inserted}건을 등록하고 중복 ${outcome.duplicates}건은 기존 기록에 연결했어요.`;
  }
  return outcome.awaitingReview > 0 ? '소비를 가져왔어요.' : '소비를 장부에 기록했어요.';
}

/** The banner after a save: what was saved, and 분류 확인함 only when something waits there. */
export function importOutcomeNotice(outcome: ImportOutcome): string {
  const saved = savedNotice(outcome);
  return outcome.awaitingReview > 0 ? `${saved} 분류 확인함에서 확인하세요.` : saved;
}
