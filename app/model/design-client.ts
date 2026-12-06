import { apiSend } from '../api';
import { completeLocally, prepareLocally } from './local-model';
import type { Dashboard } from '../../domain/contracts';
import { seoulDate } from '../../domain/ledger';
import { redactIdentifiers } from '../../domain/extraction/extraction';
import { designContext, type DesignCategory, type DesignMember } from '../../domain/design-plan';
import { generateDesign } from '../../domain/design-generation';
import { designGuardResponseSchema, newDesignTexts } from '../../domain/jev-design-guard';

/**
 * Diary design AI: Jev first checks that the (redacted) request is a design request, the on-device
 * model then plans the change, and Jev checks the free text it added. Any refusal or failure stops it.
 */
export async function designOnDevice(options: {
  group: string;
  userId: string;
  request: string;
  document: Dashboard;
  members: readonly DesignMember[];
  groupCategories: readonly DesignCategory[];
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}): Promise<Dashboard> {
  const { group, request, document, signal } = options;
  const redactedRequest = redactIdentifiers(request);

  options.onProgress?.('다이어리 꾸미기 요청인지 확인하고 있어요.');
  await apiSend(designGuardResponseSchema, `/groups/${group}/design/guard`, {
    method: 'POST',
    body: { request: redactedRequest },
    signal,
  });
  signal?.throwIfAborted();
  await prepareLocally({ signal, onProgress: options.onProgress });

  const generated = await generateDesign({
    model: completion => completeLocally(completion, { signal, onProgress: options.onProgress }),
    context: designContext({
      userId: options.userId,
      members: options.members,
      groupCategories: options.groupCategories,
      today: seoulDate(new Date()),
    }),
    request,
    document,
    createId: () => crypto.randomUUID(),
    now: () => Date.now(),
  });

  signal?.throwIfAborted();
  const added = newDesignTexts(document, generated);
  await apiSend(designGuardResponseSchema, `/groups/${group}/design/review`, {
    method: 'POST',
    body: {
      request: redactedRequest,
      texts: added.map(({ text }) => redactIdentifiers(text)),
      sources: added.map(({ source }) => source),
    },
    signal,
  });
  return generated;
}
