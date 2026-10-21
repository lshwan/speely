import type { DuplicateReview } from '../domain/duplicates';

export class ApiError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export class DuplicateReviewError extends ApiError {
  constructor(public reviews: DuplicateReview[]) {
    super(409, '비슷한 거래가 있어요. 같은 결제인지 확인하세요.');
  }
}
