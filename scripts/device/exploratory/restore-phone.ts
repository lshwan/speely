// Puts the phone back after a session that never finished its teardown (a second Ctrl-C, a kill, a crash):
//   npx tsx scripts/device/exploratory/restore-phone.ts reports/exploratory/<session>
// It reads the plan the session wrote before its first change, so it works with the harness gone.
import { resolve } from 'node:path';
import { sessionAdb } from './android-phone-setup';
import { markPhoneRestored, readPhoneRestorePlan, restorePhoneFromPlan } from './phone-restore';

const [sessionDirectory] = process.argv.slice(2);
if (sessionDirectory === undefined)
  throw new Error('Pass the session report directory: reports/exploratory/<session>');
const reportDirectory = resolve(sessionDirectory);

const saved = await readPhoneRestorePlan(reportDirectory);
switch (saved.type) {
  case 'missing':
    throw new Error(
      `No phone restore plan in ${reportDirectory}; that session never changed the phone`,
    );
  case 'restored':
    process.stderr.write('That session already put the phone back; nothing to do.\n');
    break;
  case 'pending': {
    const failures = await restorePhoneFromPlan(
      sessionAdb(process.env.SPEELY_ADB ?? 'adb', saved.plan.serial),
      saved.plan,
    );
    if (failures.length > 0) {
      for (const failure of failures)
        process.stderr.write(`${failure.label}: ${failure.message}\n`);
      process.exitCode = 1;
      break;
    }
    await markPhoneRestored(reportDirectory);
    process.stderr.write(`Phone ${saved.plan.serial} put back.\n`);
    break;
  }
  default: {
    const unhandled: never = saved;
    throw new Error(`Unknown restore plan state ${JSON.stringify(unhandled)}`);
  }
}
