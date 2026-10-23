import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { modelDirectory, modelFileName } from '../../server/model/model-downloads';
import { syntheticJevKey } from '../device/synthetic-jev';
import { mailOutboxVariable as serverOutboxVariable } from '../../tests/device/helpers/mail-outbox';
import { acceptanceLocalPort } from '../../tests/e2e/helpers/e2e-servers';
import { acceptanceUrlVariable } from '../../tests/acceptance/helpers/acceptance-target';
import { mailOutboxVariable } from '../../tests/acceptance/helpers/mailbox';

// Verifies the acceptance suite itself: the built web app and the server in production mode on this Mac, with the
// synthetic Jev and a mail outbox in place of Resend. It proves the cases and the production build work together;
// it does not prove the cloud edge, real Jev or real mail, which only a staging run covers.

const webRoot = '.cache/acceptance-web';
const runDirectory = resolve(`.cache/acceptance-local/run-${Date.now()}`);
const origin = `http://localhost:${acceptanceLocalPort}`;
// Mail links must name an HTTPS origin in production mode; the outbox keeps only their tokens.
const mailLinkOrigin = 'https://speely.example.test/';

function runStep(command: string, args: string[]): void {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
}

const modelPath = resolve(modelDirectory, modelFileName);
if (!(await stat(modelPath).catch(() => null))?.isFile())
  throw new Error(
    `The design model is missing at ${modelPath}; link a .models directory that holds it (it stays out of Git).`,
  );

runStep('npx', ['tsx', 'scripts/build/prepare-assets.ts']);
runStep('npx', ['vite', 'build', '--outDir', webRoot, '--emptyOutDir']);
await mkdir(resolve(runDirectory, 'privacy-log'), { recursive: true });

const outboxPath = resolve(runDirectory, 'mail.jsonl');
const serverLog = createWriteStream(resolve(runDirectory, 'server.jsonl'));
const server = spawn(
  'node',
  [
    '--import',
    'tsx',
    '--import',
    './scripts/device/synthetic-jev-preload.ts',
    '--import',
    './tests/device/helpers/capture-mail.ts',
    'server/index.ts',
  ],
  {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(acceptanceLocalPort),
      SPEELY_LISTEN_HOST: 'localhost',
      SPEELY_DB: resolve(runDirectory, 'ledger.sqlite'),
      SPEELY_WEB_ROOT: resolve(webRoot),
      SPEELY_PRIVACY_LOG_DIRECTORY: resolve(runDirectory, 'privacy-log'),
      SPEELY_ORIGINS: origin,
      SPEELY_LOG_LEVEL: 'debug',
      TYPESAFE_API_KEY: syntheticJevKey,
      SPEELY_MAIL_PROVIDER: 'resend',
      SPEELY_MAIL_API_KEY: 'acceptance-local-outbox',
      SPEELY_MAIL_FROM: 'sender@example.test',
      SPEELY_PUBLIC_WEB_ORIGIN: mailLinkOrigin,
      [serverOutboxVariable]: outboxPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
server.stdout.pipe(serverLog);
server.stderr.pipe(serverLog);

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    server.kill('SIGTERM');
  });
server.on('exit', code => {
  process.exitCode = code ?? 1;
});

console.log(`Production-mode server for the acceptance suite; server records in ${runDirectory}`);
console.log(`Run the web cases with:`);
console.log(
  `  ${acceptanceUrlVariable}=${origin} ${mailOutboxVariable}=${outboxPath} npx playwright test -c playwright.acceptance.config.ts`,
);
