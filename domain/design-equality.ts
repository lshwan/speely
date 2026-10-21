import { dashboardSchema } from './contracts';

// Validate and normalize object property order. Widget array order remains meaningful.
export function sameDesignContent(left: unknown, right: unknown) {
  const a = dashboardSchema.safeParse(left),
    b = dashboardSchema.safeParse(right);

  return a.success && b.success && JSON.stringify(a.data) === JSON.stringify(b.data);
}
