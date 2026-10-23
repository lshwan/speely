import { budgetedMail, mailDailyLimit } from './mail/mail-budget';
import { transactionalMail } from './mail/transactional-mail';
import { registerStaticWeb } from './static-web';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  registerModelDownloads,
  modelDirectory,
  modelMonthlyLimit,
  modelUserMonthlyLimit,
} from './model/model-downloads';
import { createApp } from './app';
import { appLinkConfig } from './app-links/app-link-config';
import { Store } from './store';
import { telemetrySettings } from './telemetry/telemetry-settings';
import {
  createServerLogger,
  logError,
  listeningTextResolver,
  logEvent,
  logLostDatabaseConnection,
} from './telemetry/server-logger';
import { ledgerDatabaseSettings, openLedgerDatabase } from './ledger-database';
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

const provider = transactionalMail(process.env, fetch, logger);

const mailLimit = mailDailyLimit(process.env.SPEELY_MAIL_DAILY_LIMIT);

mkdirSync('.data', { recursive: true, mode: 0o700 });

const ledgerDatabase = ledgerDatabaseSettings(process.env);

const store = await Store.open(
  await openLedgerDatabase(ledgerDatabase, error => logLostDatabaseConnection(logger, error)),
);

const privacyLogDirectory =
  process.env.SPEELY_PRIVACY_LOG_DIRECTORY ?? (production ? undefined : '.data/privacy-log');

const mail = provider ? await budgetedMail(store, provider, mailLimit) : undefined;

const origins = process.env.SPEELY_ORIGINS?.split(',');

const modelMonthlyBytes = modelMonthlyLimit(process.env.SPEELY_MODEL_MONTHLY_BYTES);

const modelUserMonthlyBytes = modelUserMonthlyLimit(process.env.SPEELY_MODEL_USER_MONTHLY_BYTES);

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
  origins,
  trustProxy: process.env.SPEELY_TRUST_PROXY,
  appLinks: appLinkConfig(process.env),
});

// Checked after createApp, so a quarantined restore still reports the quarantine first.
if (!privacyLogDirectory)
  throw new Error(
    'Production needs SPEELY_PRIVACY_LOG_DIRECTORY: account deletions and consent withdrawals must be logged outside the ledger file.',
  );

await registerModelDownloads(app, store, {
  root: modelDirectory,
  monthlyBytes: modelMonthlyBytes,
  userMonthlyBytes: modelUserMonthlyBytes,
});

// Explicit local harness diagnostics: route templates and status only, never
// cookies, headers, query strings, bodies, or financial records.
if (
  process.send &&
  process.env.SPEELY_TRACE_HTTP === '1' &&
  process.env.NODE_ENV !== 'production'
) {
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

if (process.env.SPEELY_WEB_ROOT) await registerStaticWeb(app, process.env.SPEELY_WEB_ROOT);

const address = await app.listen({
  port: Number(process.env.PORT ?? 8787),
  host: process.env.SPEELY_LISTEN_HOST ?? '127.0.0.1',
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
  trustedProxyCount: process.env.SPEELY_TRUST_PROXY?.split(',').length ?? 0,
  configuredOriginCount: origins?.length ?? 0,
  mailConfigured: Boolean(mail),
  mailDailyLimit: mailLimit,
  jevConfigured: Boolean(process.env.TYPESAFE_API_KEY),
  privacyLogConfigured: Boolean(privacyLogDirectory),
  staticWeb: Boolean(process.env.SPEELY_WEB_ROOT),
  modelMonthlyBytes,
  modelUserMonthlyBytes,
});

logEvent(logger, { event: 'server.listening', port: Number(new URL(address).port) });

const stopProcessHealthReports = startProcessHealthReports({
  logger,
  databasePath: ledgerDatabase.type === 'sqlite' ? ledgerDatabase.path : undefined,
});

process.send?.({ type: 'ready', address });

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
