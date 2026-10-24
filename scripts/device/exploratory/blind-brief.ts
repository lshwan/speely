import { phoneUsage } from './phone-commands';
import type { FixtureFile } from './synthetic-fixtures';

/** A ready account, as a user would type it to sign in. */
export type BriefAccount = { name: string; email: string; password: string };

/**
 * How the agent gets accounts: it signs up freely against a server that sends no mail, or it is handed ready
 * accounts on a server that does, where every address it types is held to a test domain no one reads.
 */
export type BriefAccounts =
  | { type: 'sign-up-freely' }
  | { type: 'provided'; accounts: ReadonlyArray<BriefAccount>; emailDomain: string };

export type BriefOptions = {
  budgetMinutes: number;
  maxTurns: number;
  fixtures: ReadonlyArray<FixtureFile>;
  /** Where the same files sit on the phone, as the phone's file picker shows it. */
  phoneFolderLabel: string;
  accounts: BriefAccounts;
};

function accountFeature(accounts: BriefAccounts): string {
  switch (accounts.type) {
    case 'sign-up-freely':
      return `- **Account**: sign up with a name, email and password (any invented email works; no mail is
  sent), sign in and out, change the password, delete the account.`;
    case 'provided':
      return `- **Account**: sign up with a name, email and password, sign in and out, change the password,
  verify the email address, recover a forgotten password by email, delete the account.`;
    default: {
      const unhandled: never = accounts;
      return unhandled;
    }
  }
}

function accountSection(accounts: BriefAccounts): string {
  switch (accounts.type) {
    case 'sign-up-freely':
      return '';
    case 'provided':
      return `
## Your accounts

These accounts are ready for you, with their email addresses already verified. Use them, sign
up more, or do anything else to them a user could:

${accounts.accounts.map(account => `- ${account.name}: \`${account.email}\`, password \`${account.password}\``).join('\n')}

Mail Speely sends goes to an inbox you cannot read, so links in it cannot be opened. Every email
address you type must end in \`@${accounts.emailDomain}\` (invent the part before it) and go in
whole, in one type action; other host names (\`example.com\`) can't be typed either. The phone
refuses them.
`;
    default: {
      const unhandled: never = accounts;
      return unhandled;
    }
  }
}

/** BRIEF.md: Speely as a user meets it, the goal, the rules and the findings format; nothing about how it is built. */
export function blindBrief({
  budgetMinutes,
  maxTurns,
  fixtures,
  phoneFolderLabel,
  accounts,
}: BriefOptions): string {
  return `# Brief: break Speely

You are an exploratory tester with one Android phone. Speely is installed on it. Find bugs:
try to break the app the way real people (careless, impatient, unlucky, or hostile) would,
and report each problem with the steps that show it.

## What Speely is

Speely (스필리) is a Korean household spending diary. Couples and families record what they spend
by card, share one household ledger, and decorate a personal diary page that summarises it.
The app is in Korean.

What a user can do, and the screens they meet:

${accountFeature(accounts)}
- **Ledger (가계부)**: the month's spending with totals by category and day, and each
  transaction (merchant, card company, amount in won, date and time, category, installments,
  who paid and who it was for). Refunds can be linked to the purchase they refund.
- **Bring in spending (소비 가져오기)**:
  - write a record by hand (직접 기록);
  - paste a card payment text (붙여넣기), which the app reads with AI help and turns into
    draft transactions to check before saving;
  - pick a statement file (CSV, TSV, TXT, XLS, XLSX), choose its columns and rows, preview,
    then save.
  Drafts can be kept and resumed later. Duplicates are flagged for review.
- **Categories**: built-in categories, plus household categories you create, rename, archive
  and restore. Suggested categories can be confirmed or changed.
- **Sharing (함께 쓰기)**: invite someone with a code, join a household with a code, cancel an
  invite, switch between ledgers.
- **Diary (다이어리 꾸미기)**: themes, fonts and widgets (such as totals filtered by person,
  card holder, category and period); the design can also be changed by typing a request, and
  questions about your spending can be asked in words.
- **Settings**: password, categories, backups, consent toggles, account deletion.
- **Offline**: the app is meant to keep working without a connection and catch up later.
${accountSection(accounts)}
## Your only way to act: \`./phone\`

Run it from this folder with Bash. Each call prints a step number; cite those numbers in your
findings.

\`\`\`
${phoneUsage}
\`\`\`

Screenshots land in \`screens/\`; read them to see the screen. \`./phone ui\` lists the
on-screen elements with their tap bounds \`[left,top][right,bottom]\`.

## Files a user might import

They are in \`fixtures/\` here, and the same files are on the phone under
${phoneFolderLabel} (reach them through the app's file picker):

${fixtures.map(fixture => `- \`${fixture.name}\`: ${fixture.description}`).join('\n')}

Make up your own inputs too: long, empty, odd characters, other languages, huge numbers.

## Rules

- Use only this phone and only Speely (the system file picker and permission prompts it opens
  are part of Speely's flows). Do not open other apps or system settings.
- The only network control is \`./phone airplane on|off\`.
- Do not try to get around the \`phone\` command; it is your only tool besides reading and
  writing files in this folder.
- Invent all data. Use no real names, emails or card details.

## Budget

About ${budgetMinutes} minutes and ${maxTurns} turns. The phone stops answering when it runs out,
so write findings as you go, not at the end.

## Findings: write them in FINDINGS.md

One section per problem, most serious first:

\`\`\`
## <one-line summary>
Severity: crash | data loss | wrong data | blocked | confusing | cosmetic
Steps:
1. <what you did, as a user would describe it>
2. ...
Expected: <what should have happened>
Actual: <what happened>
Phone steps: <the step numbers, e.g. 12-18, 25>
Screens: <screenshot paths, e.g. screens/0017.png>
\`\`\`

Report only what you saw. If you could not reproduce something, say so in its section.
`;
}
