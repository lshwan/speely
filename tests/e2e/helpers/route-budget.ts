import { test, request, type APIRequestContext, type APIResponse } from '@playwright/test';
import { e2eOrigin } from './e2e-servers';

const deletionResultPath = '/api/account/deletion-result';
// About half of the route's 20/min per-IP limit; one erasure scenario makes a few checks.
const deletionResultRequiredBudget = 10;
// A third of the 180/min anonymous per-address limit; signed-in requests count per account instead.
const globalRequiredBudget = 60;

async function waitWhenBudgetBelow(response: APIResponse, required: number): Promise<void> {
  const remaining = Number(response.headers()['x-ratelimit-remaining']);

  if (!Number.isFinite(remaining))
    throw new Error(`No rate-limit budget header on ${new URL(response.url()).pathname}`);
  if (remaining >= required) return;

  const seconds = Number(response.headers()['x-ratelimit-reset']);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60)
    throw new Error('Unexpected rate-limit reset header');
  test.info().setTimeout(test.info().timeout + (seconds + 1) * 1000);
  await new Promise(resolve => setTimeout(resolve, (seconds + 1) * 1000));
}

/** Waits for a fresh rate-limit window when earlier tests against this server used up the erasure-check budget. */
export async function waitForDeletionResultBudget(
  apiRequest: APIRequestContext,
  origin = e2eOrigin(),
): Promise<void> {
  // An empty body fails validation, so the probe only spends one request of the budget.
  const response = await apiRequest.post(deletionResultPath, {
    headers: { origin },
    data: {},
  });
  await waitWhenBudgetBelow(response, deletionResultRequiredBudget);
}

/** Waits for a fresh window when earlier tests on this server left fewer than `required` requests of the global budget. */
export async function waitForGlobalBudget(
  required = globalRequiredBudget,
  // The running config's server by default: compiled-file runs target local-beta, not an e2e slot.
  origin = test.info().project.use.baseURL,
): Promise<void> {
  const context = await request.newContext({ baseURL: origin });

  try {
    await waitWhenBudgetBelow(await context.get('/api/health'), required);
  } finally {
    await context.dispose();
  }
}
