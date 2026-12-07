import type { Page } from '@playwright/test';

/** The account the app remembered as its last session, which an offline start or relaunch reads. */
export async function rememberedSessionOwner(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const lastSession = await import('/app/offline/last-session.ts' as string);
    const stored = await lastSession.readLastSession();
    return stored?.ownerId ?? null;
  });
}
