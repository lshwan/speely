import { api } from '../api';
import type { Widget } from '../../domain/contracts';
import { redactIdentifiers } from '../../domain/extraction/extraction';

export type ChatAnswer = { text: string; widget?: Widget };

type LedgerChat = { ask: (group: string, prompt: string) => Promise<ChatAnswer> };

const ledgerChat: LedgerChat = Object.freeze({
  ask: (group, prompt) =>
    api<ChatAnswer>(`/groups/${group}/chat`, 'POST', { prompt: redactIdentifiers(prompt) }),
});

/** Questions about the ledger, answered by Jev; identifiers are redacted before the prompt leaves the device. */
export function useLedgerChat(): LedgerChat {
  return ledgerChat;
}
