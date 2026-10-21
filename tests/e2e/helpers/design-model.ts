import type { Page } from '@playwright/test';
import { jevModel } from '../../../domain/jev-model';

/**
 * Replaces the browser's wllama module with a scripted engine, so design runs without a model file.
 * Each completion streams the next output; `window.designModelCalls` counts completions.
 */
export async function stubDesignModel(page: Page, outputs: readonly unknown[]): Promise<void> {
  const scripted = JSON.stringify(
    outputs.map(output => (typeof output === 'string' ? output : JSON.stringify(output))),
  );

  await page.route(
    url => /wllama[^/]*\.js$/.test(url.pathname),
    route =>
      route.fulfill({
        contentType: 'application/javascript',
        body: `const outputs = ${scripted};
window.designModelCalls = 0;
export class Wllama {
  setCompat() {}
  async loadModelFromUrl() {}
  getNumThreads() { return 1; }
  async exit() {}
  async createChatCompletion(options) {
    const text = outputs[window.designModelCalls++];
    if (text === undefined) throw new Error('The scripted design model ran out of outputs');
    options.onData({choices: [{delta: {content: text}, finish_reason: 'stop'}]});
  }
}`,
      }),
  );
}

export async function designModelCalls(page: Page): Promise<number> {
  return page.evaluate(() => Number(Reflect.get(window, 'designModelCalls') ?? 0));
}

type GuardReply = { status: 200 } | { status: number; error: string };

/** Stands in for the server's Jev guard; `reply` sees which check is asked. */
export async function routeDesignGuard(
  page: Page,
  reply: (check: 'guard' | 'review') => GuardReply | Promise<GuardReply>,
): Promise<void> {
  await page.route('**/api/groups/*/design/*', async route => {
    const check = route.request().url().endsWith('/review') ? 'review' : 'guard';
    const answer = await reply(check);

    if (answer.status === 200) await route.fulfill({ json: { model: jevModel, allowed: true } });
    else
      await route.fulfill({
        status: answer.status,
        json: { error: 'error' in answer ? answer.error : '' },
      });
  });
}
