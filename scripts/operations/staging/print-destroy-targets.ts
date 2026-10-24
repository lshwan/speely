import { readFile } from 'node:fs/promises';
import { billableDestroyTargets, parseTerraformState } from './destroy-targets';

// Reads `terraform state pull` on stdin and prints, one per line, the addresses staging down
// destroys; the arguments are the addresses kept between runs. Exits 1, naming them, when a kept
// resource depends on something that is neither kept nor an API.

const state = parseTerraformState(await readFile('/dev/stdin', 'utf8'));
const plan = billableDestroyTargets(state, process.argv.slice(2));
switch (plan.type) {
  case 'targets':
    for (const address of plan.addresses) process.stdout.write(`${address}\n`);
    break;
  case 'unkept-dependencies':
    process.stderr.write(
      `kept resources depend on resources outside the kept list; add them to kept_resources or remove the dependency: ${plan.addresses.join(' ')}\n`,
    );
    process.exitCode = 1;
    break;
  default: {
    const unhandled: never = plan;
    throw new Error(`unhandled destroy plan ${JSON.stringify(unhandled)}`);
  }
}
