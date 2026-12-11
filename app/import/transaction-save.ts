import { apiSend, ApiClientError } from '../api';
import {
  duplicateReviewsSchema,
  type DuplicateReview,
  type DuplicateResolution,
} from '../../domain/duplicates';
import {
  transactionSaveResultsSchema,
  type TransactionInput,
  type TransactionSaveResult,
} from '../../domain/contracts';

/** Saves the given rows from the dialog, staging them on the device first. */
export type SaveTransactions = (transactions: TransactionInput[]) => Promise<void>;

/** Whether a staged import is sent at once, or held on the device until the server confirms the session. */
export type ImportDelivery = 'send' | 'hold-until-session-check';

export async function postTransactions(
  groupId: string,
  transactions: TransactionInput[],
  resolutions: DuplicateResolution[],
): Promise<TransactionSaveResult[]> {
  const results = await apiSend(transactionSaveResultsSchema, `/groups/${groupId}/transactions`, {
    method: 'POST',
    body: { transactions, resolutions },
  });
  if (results.length !== transactions.length) {
    throw new Error('서버 응답을 확인하지 못했어요. 보관된 요청으로 다시 확인하세요.');
  }

  return results;
}

export function duplicateReviewsIn(error: unknown): DuplicateReview[] | undefined {
  if (!(error instanceof ApiClientError) || error.status !== 409) return undefined;

  const { details } = error;
  if (!details || typeof details !== 'object' || !('duplicateReviews' in details)) return undefined;

  return duplicateReviewsSchema.parse(details.duplicateReviews);
}

/** Whether the server refused the save as invalid, so retrying it unchanged cannot succeed. */
export function isRejectedSave(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 400;
}
