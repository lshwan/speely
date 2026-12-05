import { mailDailyLimit } from './mail/mail-budget';
import { mailSettings, type MailSettings } from './mail/transactional-mail';
import { modelMonthlyLimit, modelUserMonthlyLimit } from './model/model-downloads';
import { appLinkConfig, type AppLinkConfig } from './app-links/app-link-config';
import { ledgerDatabaseSettings, type LedgerDatabaseSettings } from './ledger-database';

export type ServerSettings = {
  listen: { port: number; host: string };
  ledgerDatabase: LedgerDatabaseSettings;
  mail: MailSettings | undefined;
  mailDailyLimit: number;
  jevApiKey: string | undefined;
  privacyLogDirectory: string | undefined;
  origins: string[] | undefined;
  trustProxy: string | undefined;
  appLinks: AppLinkConfig;
  modelMonthlyBytes: number;
  modelUserMonthlyBytes: number;
  webRoot: string | undefined;
  traceHttp: boolean;
};

const defaultPort = 8787;

const defaultListenHost = '127.0.0.1';

const developmentPrivacyLogDirectory = '.data/privacy-log';

/** Every server setting outside telemetry, read from the environment once at start-up. */
export function serverSettings(
  environment: Record<string, string | undefined>,
  production: boolean,
): ServerSettings {
  return {
    listen: {
      port: Number(environment.PORT ?? defaultPort),
      host: environment.SPEELY_LISTEN_HOST ?? defaultListenHost,
    },
    ledgerDatabase: ledgerDatabaseSettings(environment),
    mail: mailSettings(environment),
    mailDailyLimit: mailDailyLimit(environment.SPEELY_MAIL_DAILY_LIMIT),
    jevApiKey: environment.TYPESAFE_API_KEY || undefined,
    privacyLogDirectory:
      environment.SPEELY_PRIVACY_LOG_DIRECTORY ??
      (production ? undefined : developmentPrivacyLogDirectory),
    origins: environment.SPEELY_ORIGINS?.split(','),
    trustProxy: environment.SPEELY_TRUST_PROXY,
    appLinks: appLinkConfig(environment),
    modelMonthlyBytes: modelMonthlyLimit(environment.SPEELY_MODEL_MONTHLY_BYTES),
    modelUserMonthlyBytes: modelUserMonthlyLimit(environment.SPEELY_MODEL_USER_MONTHLY_BYTES),
    webRoot: environment.SPEELY_WEB_ROOT || undefined,
    traceHttp: environment.SPEELY_TRACE_HTTP === '1' && !production,
  };
}
