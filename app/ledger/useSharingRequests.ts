import { z } from 'zod';
import { api, apiGet } from '../api';
import { memberSchema, type Member } from '../../domain/contracts';

type SharingRequests = {
  loadMembers: (group: string) => Promise<Member[]>;
  createInvite: (group: string) => Promise<string>;
  revokeInvite: (group: string, token: string) => Promise<void>;
  joinInvite: (token: string) => Promise<void>;
};

const sharingRequests: SharingRequests = Object.freeze({
  loadMembers: group => apiGet(z.array(memberSchema), `/groups/${group}/members`),
  async createInvite(group) {
    const invite = await api<{ token: string }>(`/groups/${group}/invites`, 'POST');
    return invite.token;
  },
  async revokeInvite(group, token) {
    await api(`/groups/${group}/invites/revoke`, 'POST', { token });
  },
  async joinInvite(token) {
    await api('/invites/join', 'POST', { token });
  },
});

/** The ledger's members and its invite codes on the server. */
export function useSharingRequests(): SharingRequests {
  return sharingRequests;
}
