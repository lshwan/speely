// Whether a blind session could start, changing nothing (docs/process/exploratory-sessions.md):
//   SPEELY_PHYSICAL_SERIAL=<serial> npx tsx scripts/device/exploratory/check-prerequisites.ts
// infra/scripts/staging.sh runs it before a run creates anything billable; it exits 1 and says what is missing.
import { blindSessionPrerequisiteProblems } from './blind-prerequisites';

const requestedSerial = process.env.SPEELY_PHYSICAL_SERIAL;
if (!requestedSerial)
  throw new Error('SPEELY_PHYSICAL_SERIAL names no test phone for the blind session');

const problems = await blindSessionPrerequisiteProblems({
  hostEnvironment: process.env,
  adbPath: process.env.SPEELY_ADB ?? 'adb',
  requestedSerial,
});

if (problems.length > 0) {
  process.stderr.write(
    `The blind session cannot run:\n${problems.map(problem => `- ${problem}`).join('\n')}\n`,
  );
  process.exitCode = 1;
} else process.stderr.write('The blind session prerequisites are in place.\n');
