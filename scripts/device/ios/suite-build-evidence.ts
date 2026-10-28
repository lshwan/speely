import { z } from 'zod';
import { suiteAuthFieldsSchema } from '../../build/suite-auth-fields-plugin';
import { verifyRecordedWebBuildEvidence } from '../../build/web-build-evidence';

const suiteReportBuildSchema = z.object({
  webBuildEvidence: z.unknown(),
  authFields: suiteAuthFieldsSchema,
});

/** A suite case report's web build, checked against the auth fields that run built with. */
export async function verifySuiteReportWebBuild(
  report: unknown,
): Promise<{ files: number; matched: boolean }> {
  const { webBuildEvidence, authFields } = suiteReportBuildSchema.parse(report);
  return verifyRecordedWebBuildEvidence(webBuildEvidence, process.cwd(), authFields);
}
