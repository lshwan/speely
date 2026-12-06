import { jevModel, type JevQuestions } from '../../domain/jev-model';
import { redactIdentifiers } from '../../domain/extraction/extraction';
import {
  designGuardRequestSchema,
  designOutputQuestions,
  designRequestQuestions,
  designReviewRequestSchema,
  isDesignRequest,
  isDiaryText,
  maskUntypedNames,
  requestEchoKind,
} from '../../domain/jev-design-guard';
import { dashboardSchema } from '../../domain/contracts';
import type { Store } from '../store';
import { ApiError } from '../api-errors';
import { jevRequestTimeoutMs, type JevAnswers, type JevClient } from '../model/jev-client';
import {
  findGroupCategory,
  listGroupCategories,
  listLedgerMembers,
  requireLedgerMember,
} from '../groups/service';
import type { DesignReviewOutcome, DesignTextShape } from '../telemetry/log-records';
import { findDashboard, memberDashboards, upsertDashboard } from './dashboards';

/** The document is returned as stored; the client parses it. */
type SavedDashboard = { id: string; revision: number; document: unknown };

type DashboardSave = {
  accountId: string;
  ledgerId: string;
  dashboardId: string;
  revision: number;
};

export async function listDashboards(
  store: Store,
  accountId: string,
  ledgerId: string,
): Promise<SavedDashboard[]> {
  await requireLedgerMember(store, accountId, ledgerId);
  return (await memberDashboards(store.db, { accountId, ledgerId })).map(row => ({
    id: row.id,
    revision: row.revision,
    document: JSON.parse(row.payload),
  }));
}

/** Saves at the next revision; a replay of the save just applied returns it instead of a conflict. */
export async function saveDashboard(
  store: Store,
  save: DashboardSave,
  raw: unknown,
): Promise<SavedDashboard> {
  const { accountId, ledgerId, dashboardId: id, revision } = save;
  await requireLedgerMember(store, accountId, ledgerId);
  const document = dashboardSchema.parse(raw);

  return store.atomic(async () => {
    const existing = await findDashboard(store.db, id);
    await requireLedgerMember(store, accountId, ledgerId);

    if (existing && (existing.user_id !== accountId || existing.group_id !== ledgerId))
      throw new ApiError(404, '화면을 찾을 수 없습니다.');

    // A lost response may replay the same payload at the previous revision.
    // Check ownership first; different edits must still conflict.
    if (
      existing &&
      existing.revision === revision + 1 &&
      existing.payload === JSON.stringify(document)
    )
      return { id, revision: existing.revision, document };

    if ((existing ? existing.revision : 0) !== revision)
      throw new ApiError(409, '화면이 다른 기기에서 변경되었습니다.');

    // After the revision check: a stale copy naming a departed member must reach the conflict flow, not a 404.
    for (const widget of document.widgets)
      for (const person of [widget.query.ownerId, widget.query.payerId, widget.query.consumerId])
        if (person) await requireLedgerMember(store, person, ledgerId);

    for (const widget of document.widgets)
      if (widget.query.groupCategoryId)
        await findGroupCategory(store, {
          accountId,
          ledgerId,
          categoryId: widget.query.groupCategoryId,
        });

    await upsertDashboard(store.db, {
      id,
      accountId,
      ledgerId,
      revision: revision + 1,
      payload: JSON.stringify(document),
    });
    return { id, revision: revision + 1, document };
  });
}

const unavailableMessage = '디자인 AI를 지금 사용할 수 없어요. 직접 편집은 계속 사용할 수 있어요.';

const quotaMessage = '오늘의 디자인 AI 사용 한도에 도달했어요. 직접 편집은 계속 사용할 수 있어요.';

const refusedRequestMessage =
  '다이어리 꾸미기 요청만 만들 수 있어요. 테마, 글꼴, 색, 위젯, 메모나 스티커를 어떻게 바꿀지 적어 주세요.';

type GuardDecision = { model: string; allowed: true };

/** How many distinct texts Jev was asked about, after masking, what it decided, and the shape of each text sent. */
type DesignReview = {
  outcome: DesignReviewOutcome;
  textCount: number;
  textShapes: DesignTextShape[];
};

/** One Jev request; every failure becomes a fixed message, so design AI fails closed and no upstream body or request text leaves. */
async function askJev(options: {
  jev: JevClient;
  userId: string;
  state: unknown;
  questions: JevQuestions;
}): Promise<JevAnswers> {
  if (!options.jev.configured()) throw new ApiError(503, unavailableMessage);
  let budget;

  try {
    budget = await options.jev.reserve(options.userId, 1, 'design');
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 429)
      throw new ApiError(429, quotaMessage);
    throw new ApiError(503, unavailableMessage);
  }

  try {
    return await budget.ask(
      { state: options.state, questions: options.questions },
      AbortSignal.timeout(jevRequestTimeoutMs),
    );
  } catch {
    throw new ApiError(503, unavailableMessage);
  } finally {
    await budget.finish();
  }
}

/** Asks Jev whether the request only changes the diary's look or layout; the on-device model runs only after this agrees. */
export async function checkDesignRequest(options: {
  jev: JevClient;
  store: Store;
  userId: string;
  groupId: string;
  input: unknown;
}): Promise<GuardDecision> {
  const request = redactIdentifiers(designGuardRequestSchema.parse(options.input).request);
  await requireLedgerMember(options.store, options.userId, options.groupId);

  const answers = await askJev({
    jev: options.jev,
    userId: options.userId,
    state: { request },
    questions: designRequestQuestions,
  });
  if (!isDesignRequest(answers)) throw new ApiError(422, refusedRequestMessage);
  return { model: jevModel, allowed: true };
}

/** Asks Jev whether the free text a generated design adds is diary decoration. Household names the request did not contain are masked first. */
export async function reviewDesignTexts(options: {
  jev: JevClient;
  store: Store;
  userId: string;
  groupId: string;
  input: unknown;
}): Promise<DesignReview> {
  const body = designReviewRequestSchema.parse(options.input);
  const request = redactIdentifiers(body.request);
  const textShapes = body.texts.map((text, index): DesignTextShape => {
    const redacted = redactIdentifiers(text);
    return {
      ...(body.sources ? { source: body.sources[index] } : {}),
      sizeBytes: Buffer.byteLength(redacted),
      requestEcho: requestEchoKind(redacted, request),
    };
  });
  const people = (await listLedgerMembers(options.store, options.userId, options.groupId)).map(
    member => member.name,
  );
  const categories = (
    await listGroupCategories(options.store, options.userId, options.groupId)
  ).map(category => category.name);
  const texts = [
    ...new Set(
      body.texts
        .map(text =>
          maskUntypedNames({ text: redactIdentifiers(text), request, people, categories }),
        )
        .filter(text => text.trim()),
    ),
  ];
  if (!texts.length) return { outcome: 'no_new_text', textCount: 0, textShapes };

  const answers = await askJev({
    jev: options.jev,
    userId: options.userId,
    state: { request, texts },
    questions: designOutputQuestions,
  });
  return {
    outcome: isDiaryText(answers) ? 'allowed' : 'refused',
    textCount: texts.length,
    textShapes,
  };
}
