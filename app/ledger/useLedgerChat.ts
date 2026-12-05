import type { z } from 'zod';
import { apiSend } from '../api';
import { chatAnswerSchema } from '../../domain/jev-chat';
import { redactIdentifiers } from '../../domain/extraction/extraction';

type ChatAnswer = z.infer<typeof chatAnswerSchema>;

type LedgerChat = { ask: (group: string, prompt: string) => Promise<ChatAnswer> };

const ledgerChat: LedgerChat = Object.freeze({
  ask: (group, prompt) =>
    apiSend(chatAnswerSchema, `/groups/${group}/chat`, {
      method: 'POST',
      body: { prompt: redactIdentifiers(prompt) },
    }),
});

/** Questions about the ledger, answered by Jev; identifiers are redacted before the prompt leaves the device. */
export function useLedgerChat(): LedgerChat {
  return ledgerChat;
}
