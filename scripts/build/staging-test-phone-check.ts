import { speelyPackage } from '../device/android/physical-device';
import { admitStagingTestPhone } from './staging-test-phone';

// The staging run's check that the test phone holds no Speely app built for another server, before the run
// creates anything and for a rehearsal that installs no previous app: the phone step later installs the
// candidate over the app, keeping its data. It never uninstalls an app itself.

const serial = process.env.SPEELY_PHYSICAL_SERIAL ?? 'SERIAL';

try {
  await admitStagingTestPhone(
    process.env,
    origin =>
      `The staging phone step installs the candidate over the test phone's Speely app, and only over one built for ${origin}; nothing was changed. Check that SPEELY_PHYSICAL_SERIAL names the test phone; if its app is a leftover test build and not your own beta, remove it with adb -s ${serial} uninstall ${speelyPackage} (erasing its data) and rerun.`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
