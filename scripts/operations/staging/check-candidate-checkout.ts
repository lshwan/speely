import { readSuiteCheckout } from '../../device/suite-runs';

// Exits 1, naming what differs, unless this checkout is exactly the commit (the full 40-hex sha) the release
// candidate was built from, by the same clean-tree rule the device suites' records use. Writes nothing.

const commit = process.argv[2] ?? '';

if (!/^[0-9a-f]{40}$/.test(commit))
  throw new Error(
    `usage: check-candidate-checkout.ts <40-hex commit>, got: ${commit || 'nothing'}`,
  );

const checkout = await readSuiteCheckout(process.cwd());

if (checkout.commit !== commit) {
  process.stderr.write(`this checkout is at ${checkout.commit}, not ${commit}\n`);
  process.exitCode = 1;
} else if (checkout.type === 'modified') {
  process.stderr.write(`this checkout of ${commit} has changes: ${checkout.paths.join(' ')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`this checkout is a clean checkout of ${commit}\n`);
}
