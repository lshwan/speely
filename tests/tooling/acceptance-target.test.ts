import { expect, it } from 'vitest';
import {
  parseAcceptanceTarget,
  phoneAcceptanceOrigin,
} from '../acceptance/helpers/acceptance-target';
import { mailboxSettings, mailOutboxVariable } from '../acceptance/helpers/mailbox';
import { mailedToken, resendReadKeyVariable } from '../../scripts/operations/staging/resend-mail';

const staging = { kind: 'deployed', origin: 'https://staging.speely.app' } as const;
const loopback = { kind: 'loopback', origin: 'http://localhost:4297' } as const;
const token = 'a'.repeat(64);

it('accepts a staging deployment and a local production-mode server', () => {
  expect(parseAcceptanceTarget('https://staging.speely.app')).toEqual(staging);
  expect(parseAcceptanceTarget('https://staging.speely.app/')).toEqual(staging);
  expect(parseAcceptanceTarget('http://localhost:4297')).toEqual(loopback);
});

it('refuses production under any spelling of its host', () => {
  for (const value of [
    'https://speely.app',
    'https://SPEELY.app',
    'https://speely.app.',
    'https://www.speely.app',
    'http://speely.app',
  ])
    expect(() => parseAcceptanceTarget(value), value).toThrow(/production/);
});

it('refuses a missing value, paths, credentials, plain HTTP off loopback and 127.0.0.1', () => {
  expect(() => parseAcceptanceTarget(undefined)).toThrow(/must name the deployment/);
  expect(() => parseAcceptanceTarget('staging.speely.app')).toThrow(/not a URL/);
  for (const value of [
    'https://staging.speely.app/api',
    'https://staging.speely.app/?x=1',
    'https://user:secret@staging.speely.app',
  ])
    expect(() => parseAcceptanceTarget(value), value).toThrow(/bare origin/);
  for (const value of ['http://staging.speely.app', 'http://127.0.0.1:4297', 'ftp://localhost'])
    expect(() => parseAcceptanceTarget(value), value).toThrow(/must be HTTPS/);
});

it('lets the phone build and the phone cases use a deployed HTTPS origin only', () => {
  expect(phoneAcceptanceOrigin('https://staging.speely.app')).toBe(staging.origin);
  expect(() => phoneAcceptanceOrigin('http://localhost:4297')).toThrow(/deployed HTTPS URL/);
  expect(() => phoneAcceptanceOrigin('https://speely.app')).toThrow(/production/);
});

it('reads mail from Resend for a deployment, and from an outbox file only for a local server', () => {
  expect(mailboxSettings({ [resendReadKeyVariable]: 're_key' }, staging)).toEqual({
    type: 'resend',
    apiKey: 're_key',
  });
  expect(mailboxSettings({ [mailOutboxVariable]: '/tmp/outbox' }, loopback)).toEqual({
    type: 'outbox',
    path: '/tmp/outbox',
  });
  expect(() => mailboxSettings({ [mailOutboxVariable]: '/tmp/outbox' }, staging)).toThrow(
    /needs Resend/,
  );
  expect(() => mailboxSettings({}, staging)).toThrow(resendReadKeyVariable);
  expect(() =>
    mailboxSettings(
      { [resendReadKeyVariable]: 're_key', [mailOutboxVariable]: '/tmp/outbox' },
      loopback,
    ),
  ).toThrow(/only one/);
});

it('takes the token of the mailed link of the asked kind, and refuses a link to another origin', () => {
  const text = [
    '인증하려면 아래 링크를 여세요.',
    `https://staging.speely.app/#recover=${'b'.repeat(64)}`,
    `https://staging.speely.app/#verify=${token}`,
  ].join('\n');
  expect(mailedToken(text, { kind: 'verify', origin: staging.origin })).toBe(token);
  expect(mailedToken('링크 없음', { kind: 'verify', origin: staging.origin })).toBeUndefined();
  expect(
    mailedToken(`https://staging.speely.app/#verify=short`, {
      kind: 'verify',
      origin: staging.origin,
    }),
  ).toBeUndefined();
  expect(() =>
    mailedToken(`https://speely.app/#verify=${token}`, { kind: 'verify', origin: staging.origin }),
  ).toThrow(/links to https:\/\/speely\.app/);
});
