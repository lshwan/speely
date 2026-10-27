import { test, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { isProductionUrl } from './acceptance-target';

// Chromium logs every failed load as a console error. 401, the signed-out answer to the session check before
// sign-in, is expected of any case. A 429 is counted from the response instead, which names its path: on a page
// or static file it is the production limit the browser waits out; on an API route it fails the case unless the
// case expects it. A case excuses any other refusal it causes on purpose with expectFailedLoad; a 5xx never is.
const failedLoadPrefix = 'Failed to load resource';
const failedLoadSignature = /status of (\d{3})|(net::ERR_[A-Z_]+)/;
const signedOutStatus = '401';
const rateLimitedStatus = 429;
const apiPathPrefix = '/api/';
const expectedFailedLoadAnnotation = 'expected failed load';
// Signatures hold colons themselves (net::ERR_…), so the reason follows a colon and a space.
const reasonSeparator = ': ';
const serverErrorStatus = 500;

/** Starts the app error a request to production leaves, so a failure's message can be read for it. */
export const productionRequestError = 'request to production';

/** Matches the app error a 5xx answer from the target leaves (`503 from POST /api/…`) in a failure's message. */
export const serverErrorAnswerPattern = /\b5\d{2} from [A-Z]+ \//;

/** The status code or network error a failed-load console message names, if it is one. */
function failedLoadOf(text: string): string | undefined {
  if (!text.startsWith(failedLoadPrefix)) return undefined;
  const match = failedLoadSignature.exec(text);
  return match?.[1] ?? match?.[2];
}

/** Excuse, for this case, failed loads with this status code or network error, which the case causes on purpose. */
export function expectFailedLoad(signature: string, reason: string): void {
  if (Number(signature) >= serverErrorStatus) throw new Error('A 5xx is never an expected failure');
  test.info().annotations.push({
    type: expectedFailedLoadAnnotation,
    description: `${signature}${reasonSeparator}${reason}`,
  });
}

/** The app errors that fail the case: all but the failed loads the case's annotations expected and 429s off the API. */
export function unexpectedAppErrors(
  appErrors: readonly AppError[],
  annotations: TestInfo['annotations'],
): string[] {
  const expected = new Set(
    annotations
      .filter(annotation => annotation.type === expectedFailedLoadAnnotation)
      .map(({ description = '' }) => description.slice(0, description.indexOf(reasonSeparator))),
  );
  return appErrors
    .filter(appError => appError.rateLimitedPath?.startsWith(apiPathPrefix) !== false)
    .filter(appError => appError.failedLoad === undefined || !expected.has(appError.failedLoad))
    .map(appError => appError.text);
}

/** Something the app did that may fail a case: the failed load it was, and the path a 429 answered. */
export type AppError = { text: string; failedLoad?: string; rateLimitedPath?: string };

/** How many 429s each path answered, for the case's attachments. */
export function rateLimitedCounts(appErrors: readonly AppError[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { rateLimitedPath } of appErrors)
    if (rateLimitedPath !== undefined) counts[rateLimitedPath] = (counts[rateLimitedPath] ?? 0) + 1;
  return counts;
}

/** Attach the 429s each path answered this case's browser or app, so a run shows how close it ran to the limits. */
export async function attachRateLimitedCounts(
  testInfo: TestInfo,
  { name, appErrors }: { name: string; appErrors: readonly AppError[] },
): Promise<void> {
  await testInfo.attach(name, {
    contentType: 'application/json',
    body: JSON.stringify(rateLimitedCounts(appErrors), null, 2),
  });
}

/** Collect what fails a case on this page: uncaught errors, console errors and 5xx answers from the target. */
export function watchAppErrors(
  page: Page,
  { origin, appErrors }: { origin: string; appErrors: AppError[] },
): void {
  page.on('pageerror', error => appErrors.push({ text: `page error: ${String(error)}` }));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const failedLoad = failedLoadOf(message.text());
    if (failedLoad === signedOutStatus || failedLoad === String(rateLimitedStatus)) return;
    appErrors.push({ text: `console error: ${message.text()}`, failedLoad });
  });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === origin && response.status() === rateLimitedStatus)
      appErrors.push({
        text: `429 from ${response.request().method()} ${url.pathname}`,
        failedLoad: String(rateLimitedStatus),
        rateLimitedPath: url.pathname,
      });
    if (url.origin === origin && response.status() >= serverErrorStatus)
      appErrors.push({
        text: `${response.status()} from ${response.request().method()} ${url.pathname}`,
      });
  });
}

/** Abort, and fail the case on, any request this browser makes to production during a run. */
export async function blockProduction(
  context: BrowserContext,
  { appErrors }: { appErrors: AppError[] },
): Promise<void> {
  await context.route(
    url => isProductionUrl(url),
    async route => {
      appErrors.push({
        text: `${productionRequestError}: ${route.request().method()} ${new URL(route.request().url()).origin}`,
      });
      await route.abort('blockedbyclient');
    },
  );
}
