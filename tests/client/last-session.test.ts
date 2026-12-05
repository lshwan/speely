import { expect, it } from 'vitest';
import { isLastSessionFresh, offlineStartLifetimeMs } from '../../app/offline/last-session';

const confirmedAt = Date.UTC(2026, 11, 1, 3, 0, 0);

const session = {
  ownerId: '6f1c2a4e-1111-4a2b-8c3d-000000000001',
  groupId: '6f1c2a4e-1111-4a2b-8c3d-000000000002',
  confirmedAt,
};

it('starts offline for seven days after the server last confirmed the session, and not a moment longer', () => {
  expect(isLastSessionFresh(session, confirmedAt)).toBe(true);
  expect(isLastSessionFresh(session, confirmedAt + offlineStartLifetimeMs)).toBe(true);
  expect(isLastSessionFresh(session, confirmedAt + offlineStartLifetimeMs + 1)).toBe(false);
  expect(offlineStartLifetimeMs).toBe(7 * 24 * 60 * 60 * 1000);
});

it('refuses a session confirmed in the future, so a clock set back cannot stretch the seven days', () => {
  expect(isLastSessionFresh(session, confirmedAt - 1)).toBe(false);
});
