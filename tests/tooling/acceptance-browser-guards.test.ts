import { describe, expect, it } from 'vitest';
import {
  rateLimitedCounts,
  unexpectedAppErrors,
  type AppError,
} from '../acceptance/helpers/browser-guards';

const conflict: AppError = { text: 'console error: 409', failedLoad: '409' };
const offline: AppError = {
  text: 'console error: net::ERR_INTERNET_DISCONNECTED',
  failedLoad: 'net::ERR_INTERNET_DISCONNECTED',
};
const pageError: AppError = { text: 'page error: boom' };

function expected(description: string) {
  return { type: 'expected failed load', description };
}

describe('unexpectedAppErrors', () => {
  it('excuses only the failed loads a case declared, status codes and network errors alike', () => {
    expect(
      unexpectedAppErrors(
        [conflict, offline, pageError],
        [
          expected('409: a conflict'),
          expected('net::ERR_INTERNET_DISCONNECTED: offline: on purpose'),
        ],
      ),
    ).toEqual(['page error: boom']);
  });

  it('counts every failed load a case did not declare', () => {
    expect(unexpectedAppErrors([conflict, offline], [expected('400: another refusal')])).toEqual([
      'console error: 409',
      'console error: net::ERR_INTERNET_DISCONNECTED',
    ]);
  });

  it('excuses a 429 on a page or static file, but not on an API route the case did not expect', () => {
    const page: AppError = { text: '429 from GET /', failedLoad: '429', rateLimitedPath: '/' };
    const script: AppError = {
      text: '429 from GET /assets/app.js',
      failedLoad: '429',
      rateLimitedPath: '/assets/app.js',
    };
    const login: AppError = {
      text: '429 from POST /api/auth/login',
      failedLoad: '429',
      rateLimitedPath: '/api/auth/login',
    };
    expect(unexpectedAppErrors([page, script, login], [])).toEqual([
      '429 from POST /api/auth/login',
    ]);
    expect(
      unexpectedAppErrors([login], [expected('429: the case waits out the login limit')]),
    ).toEqual([]);
    expect(rateLimitedCounts([page, login, login])).toEqual({ '/': 1, '/api/auth/login': 2 });
  });
});
