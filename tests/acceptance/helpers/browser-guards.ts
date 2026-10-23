import { test, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { isProductionUrl } from './acceptance-target';

// Chromium logs every failed load as a console error. Two are expected of any case: 401, the signed-out answer
// to the session check before sign-in, and 429, the production rate limit the app and the suite wait out. A case
// excuses any other refusal it causes on purpose with expectFailedLoad; a 5xx never is.
const failedLoadPrefix = 'Failed to load resource';
const failedLoadSignature = /status of (\d{3})|(net::ERR_[A-Z_]+)/;
const alwaysExpectedFailedLoads: ReadonlySet<string> = new Set(['401', '429']);
const expectedFailedLoadAnnotation = 'expected failed load';
// Signatures hold colons themselves (net::ERR_…), so the reason follows a colon and a space.
const reasonSeparator = ': ';
const serverErrorStatus = 500;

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

/** The app errors that fail the case: all but the failed loads the case's annotations expected. */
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
    .filter(appError => appError.failedLoad === undefined || !expected.has(appError.failedLoad))
    .map(appError => appError.text);
}

/** Something the app did that fails a case, with the failed load it was, when it was one. */
export type AppError = { text: string; failedLoad?: string };

/** Collect what fails a case on this page: uncaught errors, console errors and 5xx answers from the target. */
export function watchAppErrors(
  page: Page,
  { origin, appErrors }: { origin: string; appErrors: AppError[] },
): void {
  page.on('pageerror', error => appErrors.push({ text: `page error: ${String(error)}` }));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const failedLoad = failedLoadOf(message.text());
    if (failedLoad !== undefined && alwaysExpectedFailedLoads.has(failedLoad)) return;
    appErrors.push({ text: `console error: ${message.text()}`, failedLoad });
  });
  page.on('response', response => {
    const url = new URL(response.url());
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
        text: `request to production: ${route.request().method()} ${new URL(route.request().url()).origin}`,
      });
      await route.abort('blockedbyclient');
    },
  );
}
