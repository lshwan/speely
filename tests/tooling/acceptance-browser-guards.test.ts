import { describe, expect, it } from 'vitest';
import { unexpectedAppErrors, type AppError } from '../acceptance/helpers/browser-guards';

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
});
