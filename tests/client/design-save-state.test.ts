import { expect, test } from 'vitest';
import {
  acceptLatestDesign,
  dropDesignSend,
  rejectDesignSend,
  sendDesign,
  settledDesignSave,
  showLatestDesign,
  unconfirmedRequest,
} from '../../app/design/design-save-state';
import type { SavedDashboard } from '../../domain/contracts';
import { template } from '../../domain/templates';
import type { DesignDraft } from '../../app/offline/design-drafts';

const designId = '00000000-0000-4000-8000-000000000001';

function request(revision: number): DesignDraft {
  return { id: designId, revision, document: template('paper') };
}

function serverDesign(revision: number): SavedDashboard {
  return { id: designId, revision, document: template('sage') };
}

test('a save stays unconfirmed until its answer settles it, and only its own refusal drops it', () => {
  const first = request(1);
  const sending = sendDesign(settledDesignSave, first);
  expect(unconfirmedRequest(sending)).toBe(first);

  expect(dropDesignSend(sending, request(1))).toBe(sending);
  expect(dropDesignSend(sending, first)).toEqual(settledDesignSave);
});

test('a refused save becomes a conflict that keeps a resend apart from the rejected request', () => {
  const rejected = request(1);
  const conflict = rejectDesignSend(rejected);
  expect(unconfirmedRequest(conflict)).toBeNull();

  const shown = showLatestDesign(conflict, serverDesign(2));
  const resend = request(2);
  const resending = sendDesign(shown, resend);

  expect(resending).toMatchObject({ type: 'conflict', rejected, resend });
  expect(unconfirmedRequest(resending)).toBe(resend);
  expect(dropDesignSend(resending, resend)).toMatchObject({ type: 'conflict', resend: null });
});

test('taking the server design ends the conflict but keeps an unanswered resend', () => {
  const conflict = showLatestDesign(rejectDesignSend(request(1)), serverDesign(2));
  expect(acceptLatestDesign(conflict)).toEqual(settledDesignSave);

  const resend = request(2);
  expect(acceptLatestDesign(sendDesign(conflict, resend))).toEqual({
    type: 'unconfirmed',
    request: resend,
  });
});
