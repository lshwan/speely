import { budgetedMail } from './mail/mail-budget';
import { transactionalMail } from './mail/transactional-mail';
import { registerStaticWeb } from './static-web';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { registerModelDownloads, modelDirectory } from './model/model-downloads';
import { createApp } from './app';
import { Store } from './store';
import { telemetrySettings } from './telemetry/telemetry-settings';
import {
  createServerLogger,
  logError,
  listeningTextResolver,
  logEvent,
  logLostDatabaseConnection,
} from './telemetry/server-logger';
import { openLedgerDatabase } from './ledger-database';
import { serverSettings } from './server-settings';
import { startTracing } from './telemetry/tracing';
import { startProcessHealthReports } from './telemetry/process-health';
import {
  createCategorizationLog,
  discardedCategorizationLog,
} from './telemetry/categorization-log';
import { schemaVersion } from '../db/migrate';

const production = process.env.NODE_ENV === 'production';

const telemetry = telemetrySettings(process.env, production);

const logger = createServerLogger(telemetry.log);

const tracing = startTracing(telemetry.tracing);

process.on('uncaughtExceptionMonitor', error => logError(logger, error));

// Parsed after the logger and monitor exist, so an invalid setting still reaches server.error.
const settings = serverSettings(process.env, production);

const { ledgerDatabase, privacyLogDirectory } = settings;

mkdirSync('.data', { recursive: true, mode: 0o700 });

const store = await Store.open(
  await openLedgerDatabase(ledgerDatabase, error => logLostDatabaseConnection(logger, error)),
);

const mail = settings.mail
  ? await budgetedMail(
      store,
      transactionalMail(settings.mail, fetch, logger),
      settings.mailDailyLimit,
    )
  : undefined;

const categorizationLog = telemetry.categorizationLog
  ? createCategorizationLog({ write: line => process.stdout.write(line) })
  : discardedCategorizationLog();

const { app } = await createApp({
  store,
  categorizationLog,
  verificationMail: mail,
  recoveryMail: mail,
  production,
  privacyLog: privacyLogDirectory ? { directory: resolve(privacyLogDirectory) } : undefined,
  logger,
  origins: settings.origins,
  trustProxy: settings.trustProxy,
  appLinks: settings.appLinks,
  jevApiKey: settings.jevApiKey,
});

// Checked after createApp, so a quarantined restore still reports the quarantine first.
if (!privacyLogDirectory)
  throw new Error(
    'Production needs SPEELY_PRIVACY_LOG_DIRECTORY: account deletions and consent withdrawals must be logged outside the ledger file.',
  );

await registerModelDownloads(app, store, {
  root: modelDirectory,
  monthlyBytes: settings.modelMonthlyBytes,
  userMonthlyBytes: settings.modelUserMonthlyBytes,
});

// Explicit local harness diagnostics: route templates and status only, never
// cookies, headers, query strings, bodies, or financial records.
if (process.send && settings.traceHttp) {
  app.addHook('onRequest', async request => {
    process.send?.({
      type: 'http-trace',
      stage: 'request',
      id: request.id,
      method: request.method,
      route: request.routeOptions.url ?? 'unmatched',
    });
  });

  app.addHook('onResponse', async (request, reply) => {
    process.send?.({
      type: 'http-trace',
      stage: 'response',
      id: request.id,
      method: request.method,
      route: request.routeOptions.url ?? 'unmatched',
      status: reply.statusCode,
    });
  });
}

if (settings.webRoot) await registerStaticWeb(app, settings.webRoot);

const address = await app.listen({
  ...settings.listen,
  listenTextResolver: listeningTextResolver,
});

logEvent(logger, {
  event: 'server.started',
  production,
  database: ledgerDatabase.type,
  schemaVersion: await schemaVersion(store.db),
  logLevel: telemetry.log.level,
  traceSampleRatio: telemetry.tracing.sampleRatio,
  traceExport: Boolean(telemetry.tracing.otlpTracesEndpoint),
  categorizationLog: telemetry.categorizationLog,
  trustedProxyCount: settings.trustProxy?.split(',').length ?? 0,
  configuredOriginCount: settings.origins?.length ?? 0,
  mailConfigured: Boolean(mail),
  mailDailyLimit: settings.mailDailyLimit,
  jevConfigured: settings.jevApiKey !== undefined,
  privacyLogConfigured: Boolean(privacyLogDirectory),
  staticWeb: settings.webRoot !== undefined,
  modelMonthlyBytes: settings.modelMonthlyBytes,
  modelUserMonthlyBytes: settings.modelUserMonthlyBytes,
});

const stopProcessHealthReports = startProcessHealthReports({
  logger,
  databasePath: ledgerDatabase.type === 'sqlite' ? ledgerDatabase.path : undefined,
});

for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, async () => {
    logEvent(logger, { event: 'server.stopping' });
    stopProcessHealthReports();
    await app.close();
    categorizationLog.stop();
    await store.close();
    await tracing.shutdown();
    process.exit(0);
  });

logEvent(logger, { event: 'server.listening', port: Number(new URL(address).port) });

process.send?.({ type: 'ready', address });
