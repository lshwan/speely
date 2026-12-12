import type { Page } from '@playwright/test';

/** The account the app remembered as its last session, which an offline start or relaunch reads. */
export async function rememberedSessionOwner(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const lastSession = await import('/app/offline/last-session.ts' as string);
    const stored = await lastSession.readLastSession();
    return stored?.ownerId ?? null;
  });
}

/** Forgets the remembered session, so a start without the server shows only the connection error. */
export async function forgetRememberedSession(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const lastSession = await import('/app/offline/last-session.ts' as string);
    await lastSession.forgetLastSession();
  });
}
