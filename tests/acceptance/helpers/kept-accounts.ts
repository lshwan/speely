import { appendFile, readFile } from 'node:fs/promises';
import { z } from 'zod';

/** Names a file: the cases keep their accounts and append them to it instead of deleting them. */
export const keptAccountsVariable = 'SPEELY_ACCEPTANCE_KEEP_ACCOUNTS';

/** Names a run apart from the default one, so its report does not overwrite another run's. */
export const runLabelVariable = 'SPEELY_ACCEPTANCE_RUN_LABEL';

const runLabelPattern = /^[a-z0-9-]+$/;

const keptAccountSchema = z
  .object({
    name: z.string(),
    email: z.email(),
    // Newest first: a case records a new password before it submits one.
    passwords: z.array(z.string()).min(1),
  })
  .strict();

/** An account a case left on the deployment on purpose, with every password it may have now. */
export type KeptAccount = z.infer<typeof keptAccountSchema>;

/** The JSON report a run writes: the default name, or one carrying the run's label. */
export function acceptanceReportPath(defaultName: string, label: string | undefined): string {
  if (label === undefined || label === '') return `reports/${defaultName}.json`;
  return `reports/${defaultName}-${checkedRunLabel(label)}.json`;
}

/** Where a run's attachments go: Playwright empties it as a run starts, so a labelled run keeps its own. */
export function acceptanceOutputDirectory(defaultName: string, label: string | undefined): string {
  if (label === undefined || label === '') return 'test-results';
  return `test-results/${defaultName}-${checkedRunLabel(label)}`;
}

function checkedRunLabel(label: string): string {
  if (!runLabelPattern.test(label))
    throw new Error(`${runLabelVariable} must be lowercase letters, digits and dashes`);
  return label;
}

/** The run directory is git-ignored and holds synthetic accounts only. */
export async function appendKeptAccounts(
  path: string,
  accounts: readonly KeptAccount[],
): Promise<void> {
  if (accounts.length === 0) return;
  const lines = accounts.map(account => JSON.stringify(keptAccountSchema.parse(account)) + '\n');
  await appendFile(path, lines.join(''), { mode: 0o600 });
}

export async function readKeptAccounts(path: string): Promise<KeptAccount[]> {
  const lines = (await readFile(path, 'utf8')).split('\n').filter(line => line.trim() !== '');
  return lines.map(line => keptAccountSchema.parse(JSON.parse(line)));
}
