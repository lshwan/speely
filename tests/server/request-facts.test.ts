import { expect, it } from 'vitest';
import { z } from 'zod';
import {
  acceptLanguageOf,
  clientOf,
  mediaTypeOf,
  userAgentFamilyOf,
} from '../../server/telemetry/request-facts';
import { createServerLogger, logRefusal } from '../../server/telemetry/server-logger';
import { ApiError } from '../../server/api-errors';

const userAgents = {
  androidWebView:
    'Mozilla/5.0 (Linux; Android 15; SM-S921N Build/AP3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/141.0 Mobile Safari/537.36',
  iosWebView:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  iosSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1',
  samsung:
    'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0 Mobile Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/141.0 Safari/537.36 Edg/141.0',
  desktopChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/141.0 Safari/537.36',
  healthCheck: 'GoogleHC/1.0',
};

it('tells the app shells and browsers apart without keeping the user agent', () => {
  expect(userAgentFamilyOf({ 'user-agent': userAgents.androidWebView })).toBe('android-webview');
  expect(userAgentFamilyOf({ 'user-agent': userAgents.iosWebView })).toBe('ios-webview');
  expect(userAgentFamilyOf({ 'user-agent': userAgents.iosSafari })).toBe('safari');
  expect(userAgentFamilyOf({ 'user-agent': userAgents.samsung })).toBe('samsung');
  expect(userAgentFamilyOf({ 'user-agent': userAgents.edge })).toBe('edge');
  expect(userAgentFamilyOf({ 'user-agent': userAgents.desktopChrome })).toBe('chrome');
  expect(userAgentFamilyOf({ 'user-agent': userAgents.healthCheck })).toBe('google-health-check');
  expect(userAgentFamilyOf({})).toBe('none');

  expect(clientOf({ 'x-speely-client': 'ios/1.2.0-beta.3' })).toEqual({
    kind: 'ios',
    version: '1.2.0-beta.3',
  });
  expect(clientOf({ origin: 'https://localhost' })).toEqual({ kind: 'android' });
  expect(clientOf({ origin: 'capacitor://localhost' })).toEqual({ kind: 'ios' });
  expect(clientOf({ 'sec-fetch-mode': 'cors' })).toEqual({ kind: 'web' });
  expect(clientOf({ 'x-speely-client': 'android/<script>' })).toEqual({ kind: 'unknown' });

  expect(acceptLanguageOf({ 'accept-language': 'ko-KR,ko;q=0.9' })).toBe('ko-KR');
  expect(acceptLanguageOf({ 'accept-language': 'a@b.c' })).toBeUndefined();
  expect(mediaTypeOf('multipart/form-data; boundary=secret')).toBe('multipart/form-data');
});

it('logs zod issue paths and codes but never input values or input-chosen keys', () => {
  const lines: Record<string, unknown>[] = [];
  const logger = createServerLogger(
    { level: 'info', format: 'json' },
    { write: line => lines.push(JSON.parse(line)) },
  );
  const schema = z
    .object({ amount: z.number(), successors: z.record(z.uuid(), z.uuid()) })
    .strict();
  const parsed = schema.safeParse({
    amount: '45,000원',
    successors: { 'owner@example.test': 'not-a-uuid' },
  });
  if (parsed.success) throw new Error('the synthetic input should be invalid');
  logRefusal(logger, parsed.error);
  logRefusal(logger, new ApiError(409, '비밀번호가 변경되었습니다. 다시 로그인하세요.'));

  expect(lines[0]).toMatchObject({
    event: 'request.invalid',
    issues: expect.arrayContaining([{ path: ['amount'], code: 'invalid_type' }]),
  });
  expect(JSON.stringify(lines[0].issues)).toContain('"*"');
  expect(lines[1]).toMatchObject({
    event: 'request.refused',
    status: 409,
    errorName: 'ApiError',
    userMessage: '비밀번호가 변경되었습니다. 다시 로그인하세요.',
  });
  const logged = JSON.stringify(lines);
  for (const value of ['45,000', 'owner@example.test', 'not-a-uuid'])
    expect(logged).not.toContain(value);
});
