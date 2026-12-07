import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { z } from 'zod';

const axeRuleTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const contrastMeasurementSchema = z.object({
  contrastRatio: z.number().positive(),
  expectedContrastRatio: z.string().regex(/^[\d.]+:1$/),
});

/** axe leaves very short text ("일", "원") as incomplete; its measured ratio still decides. */
function failsMeasuredContrast(node: { any: ReadonlyArray<{ data: unknown }> }): boolean {
  const measurement = contrastMeasurementSchema.safeParse(node.any[0]?.data);
  if (!measurement.success) return false;
  return measurement.data.contrastRatio < Number.parseFloat(measurement.data.expectedContrastRatio);
}

export async function axeViolations(page: Page, screen: string): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(axeRuleTags).analyze();
  const shortTextContrast = results.incomplete
    .filter(check => check.id === 'color-contrast')
    .map(check => ({ ...check, nodes: check.nodes.filter(failsMeasuredContrast) }));
  return [...results.violations, ...shortTextContrast].flatMap(violation =>
    violation.nodes.map(node => {
      const detail = node.any[0]?.message ?? violation.help;
      return `${screen}: ${violation.id} at ${node.target.join(' ')} (${detail})`;
    }),
  );
}
