import { expect, it } from 'vitest';
import { serverSettings } from '../../server/server-settings';

it('leaves mail, Jev, app links and static web unconfigured when nothing is set', () => {
  expect(serverSettings({}, false)).toEqual({
    listen: { port: 8787, host: '127.0.0.1' },
    ledgerDatabase: { type: 'sqlite', path: '.data/speely.sqlite' },
    mail: undefined,
    mailDailyLimit: 100,
    jevApiKey: undefined,
    privacyLogDirectory: '.data/privacy-log',
    origins: undefined,
    trustProxy: undefined,
    appLinks: { androidCertificateFingerprints: [], iosAppIds: [] },
    modelMonthlyBytes: 100 * 1024 ** 3,
    modelUserMonthlyBytes: 5 * 1024 ** 3,
    webRoot: undefined,
    traceHttp: false,
  });
});

it('treats an empty Jev key or web root as unset', () => {
  const settings = serverSettings({ TYPESAFE_API_KEY: '', SPEELY_WEB_ROOT: '' }, false);

  expect(settings.jevApiKey).toBeUndefined();
  expect(settings.webRoot).toBeUndefined();
});

it('has no default privacy log directory and no HTTP trace in production', () => {
  const settings = serverSettings({ SPEELY_TRACE_HTTP: '1' }, true);

  expect(settings.privacyLogDirectory).toBeUndefined();
  expect(settings.traceHttp).toBe(false);
  expect(serverSettings({ SPEELY_TRACE_HTTP: '1' }, false).traceHttp).toBe(true);
});

it('passes the configured values through, parsed', () => {
  const settings = serverSettings(
    {
      PORT: '4183',
      SPEELY_LISTEN_HOST: '0.0.0.0',
      SPEELY_ORIGINS: 'https://a.example.test,https://b.example.test',
      SPEELY_MAIL_PROVIDER: 'resend',
      SPEELY_MAIL_API_KEY: 'synthetic-mail-key',
      SPEELY_MAIL_FROM: 'sender@example.test',
      SPEELY_PUBLIC_WEB_ORIGIN: 'https://speely.example.test',
      TYPESAFE_API_KEY: 'synthetic-jev-key',
    },
    true,
  );

  expect(settings.listen).toEqual({ port: 4183, host: '0.0.0.0' });
  expect(settings.origins).toEqual(['https://a.example.test', 'https://b.example.test']);
  expect(settings.mail).toEqual({
    apiKey: 'synthetic-mail-key',
    sender: 'sender@example.test',
    webOrigin: new URL('https://speely.example.test'),
  });
  expect(settings.jevApiKey).toBe('synthetic-jev-key');
});

it('refuses an invalid setting at start-up', () => {
  expect(() => serverSettings({ SPEELY_MAIL_DAILY_LIMIT: '0' }, false)).toThrow(
    'SPEELY_MAIL_DAILY_LIMIT',
  );
  expect(() => serverSettings({ SPEELY_MAIL_API_KEY: 'synthetic-mail-key' }, false)).toThrow(
    'mail configuration',
  );
});
