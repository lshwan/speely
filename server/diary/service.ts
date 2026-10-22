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
} from '../../domain/jev-design-guard';
import type { Store } from '../store';
import { ApiError } from '../api-errors';
import { jevRequestTimeoutMs, type JevAnswers, type JevClient } from '../model/jev-client';

const unavailableMessage = '디자인 AI를 지금 사용할 수 없어요. 직접 편집은 계속 사용할 수 있어요.';

const quotaMessage = '오늘의 디자인 AI 사용 한도에 도달했어요. 직접 편집은 계속 사용할 수 있어요.';

const refusedRequestMessage =
  '다이어리 꾸미기 요청만 만들 수 있어요. 테마, 글꼴, 색, 위젯, 메모나 스티커를 어떻게 바꿀지 적어 주세요.';

const refusedOutputMessage =
  '만든 디자인의 문구가 다이어리 꾸미기와 맞지 않아요. 요청을 바꿔 다시 시도하세요.';

type GuardDecision = { model: string; allowed: true };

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
  await options.store.member(options.userId, options.groupId);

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
}): Promise<GuardDecision> {
  const body = designReviewRequestSchema.parse(options.input);
  const request = redactIdentifiers(body.request);
  const people = (await options.store.members(options.userId, options.groupId)).map(
    member => member.name,
  );
  const categories = (await options.store.groupCategories(options.userId, options.groupId)).map(
    category => category.name,
  );
  const texts = [
    ...new Set(
      body.texts
        .map(text =>
          maskUntypedNames({ text: redactIdentifiers(text), request, people, categories }),
        )
        .filter(text => text.trim()),
    ),
  ];
  if (!texts.length) return { model: jevModel, allowed: true };

  const answers = await askJev({
    jev: options.jev,
    userId: options.userId,
    state: { request, texts },
    questions: designOutputQuestions,
  });
  if (!isDiaryText(answers)) throw new ApiError(422, refusedOutputMessage);
  return { model: jevModel, allowed: true };
}
