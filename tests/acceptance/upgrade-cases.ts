// The staging upgrade rehearsal's cases (infra/scripts/staging/upgrade.sh), by id. The rehearsal reads these
// from the previous release's own tree, so the ids always match the specs that drive that release's apps.

/** Run against the previous release with their accounts kept: between them, the stored state the rehearsal carries. */
export const webSeedCases: readonly string[] = Object.freeze([
  'W04',
  'W05',
  'W06',
  'W08',
  'W09',
  'W10',
  'W12',
  'W14',
  'W15',
  'W16',
  'W18',
  'W20',
  'W22',
  'W25',
]);

export const phoneSeedCases: readonly string[] = Object.freeze(['P01', 'P03']);

/**
 * The previous release's installed app against the candidate server: sign-in, a save, a read. Only cases whose
 * other side is the HTTP API belong here: after the switch a browser runs the candidate's web app, which the
 * previous release's specs were not written for.
 */
export const previousAppCases: readonly string[] = Object.freeze(['P18']);

/** Run on the simulator against the previous release with their accounts kept, as the web and phone seeds are. */
export const iosSeedCases: readonly string[] = Object.freeze(['I08', 'I09']);

/**
 * The previous release's iOS app against the candidate server: sign-up, a manual save, pasted card text through
 * Jev, and both read back after a relaunch. Every iOS case is simulator and API only, so any may go here.
 */
export const iosPreviousAppCases: readonly string[] = Object.freeze(['I01']);
