import { admitStagingTestPhone } from './staging-test-phone';

// The staging run's check that the test phone holds no Speely app built for another server, for a rehearsal
// that installs no previous app: the phone step later installs the candidate over the app, keeping its data.

await admitStagingTestPhone(
  process.env,
  origin =>
    `The staging phone step installs the candidate over the test phone's Speely app, and only over one built for ${origin}; nothing was changed. Check that SPEELY_PHYSICAL_SERIAL names the test phone.`,
);
