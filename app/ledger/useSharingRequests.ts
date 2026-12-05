import { z } from 'zod';
import { apiGet, apiSend } from '../api';
import {
  acknowledgementSchema,
  createdInviteSchema,
  memberSchema,
  pendingInviteSchema,
  type CreatedInvite,
  type Member,
  type PendingInvite,
} from '../../domain/contracts';

type SharingRequests = {
  loadMembers: (group: string) => Promise<Member[]>;
  loadInvites: (group: string) => Promise<PendingInvite[]>;
  createInvite: (group: string) => Promise<CreatedInvite>;
  revokeInvite: (group: string, inviteId: string) => Promise<void>;
  joinInvite: (token: string) => Promise<void>;
};

const sharingRequests: SharingRequests = Object.freeze({
  loadMembers: group => apiGet(z.array(memberSchema), `/groups/${group}/members`),
  loadInvites: group => apiGet(z.array(pendingInviteSchema), `/groups/${group}/invites`),
  createInvite: group =>
    apiSend(createdInviteSchema, `/groups/${group}/invites`, { method: 'POST' }),
  async revokeInvite(group, inviteId) {
    await apiSend(acknowledgementSchema, `/groups/${group}/invites/revoke`, {
      method: 'POST',
      body: { inviteId },
    });
  },
  async joinInvite(token) {
    await apiSend(acknowledgementSchema, '/invites/join', { method: 'POST', body: { token } });
  },
});

/** The ledger's members and its invite codes on the server. */
export function useSharingRequests(): SharingRequests {
  return sharingRequests;
}
