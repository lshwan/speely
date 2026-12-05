// Erases the staging acceptance simulator after an iOS acceptance run that was stopped before its global
// teardown erased it (infra/scripts/staging/upgrade.sh).
import { acceptanceSimulator, releaseSimulatorTarget } from './ios-simulator';

await releaseSimulatorTarget(acceptanceSimulator);
console.error(`released ${acceptanceSimulator.name}`);
