import type { Page } from '@playwright/test';
import { z } from 'zod';
import { jevModel } from '../../../domain/jev-model';

const suggestionRequestSchema = z.object({ merchants: z.array(z.string()).min(1) });

/**
 * Answers every category suggestion with 기타 without reaching Jev, for specs about something
 * else: an agreed account always asks for suggestions after a read.
 */
export async function suggestEveryCategoryAsOther(page: Page): Promise<void> {
  await page.route('**/api/categories/suggest', async route => {
    const { merchants } = suggestionRequestSchema.parse(route.request().postDataJSON());
    await route.fulfill({
      json: {
        model: jevModel,
        categories: merchants.map(() => ({ category: '기타', confidence: 0.5 })),
      },
    });
  });
}
