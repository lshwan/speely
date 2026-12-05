import { z } from 'zod';
import { ApiClientError, api, apiGet } from '../api';
import {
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
  async createInvite(group) {
    const created = createdInviteSchema.safeParse(await api(`/groups/${group}/invites`, 'POST'));
    if (!created.success)
      throw new ApiClientError(
        '서버 응답을 확인하지 못했어요. 앱을 새로고침한 뒤 다시 시도하세요.',
        502,
        created.error.issues,
      );
    return created.data;
  },
  async revokeInvite(group, inviteId) {
    await api(`/groups/${group}/invites/revoke`, 'POST', { inviteId });
  },
  async joinInvite(token) {
    await api('/invites/join', 'POST', { token });
  },
});

/** The ledger's members and its invite codes on the server. */
export function useSharingRequests(): SharingRequests {
  return sharingRequests;
}
