import { readFile } from 'node:fs/promises';
import { billableDestroyTargets, parseTerraformState } from './destroy-targets';

// Reads `terraform state pull` on stdin and prints, one per line, the addresses staging down
// destroys; the arguments are the addresses kept between runs.

const state = parseTerraformState(await readFile('/dev/stdin', 'utf8'));
for (const address of billableDestroyTargets(state, process.argv.slice(2))) {
  process.stdout.write(`${address}\n`);
}
