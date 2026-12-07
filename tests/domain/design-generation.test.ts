// Planning and applying diary designs with a scripted model double; real-model quality is evaluated separately.
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { template } from '../../domain/templates';
import { designContext, type DesignContext } from '../../domain/design-plan';
import {
  designPlanMaxTokens,
  generateDesign,
  type DesignCompletion,
} from '../../domain/design-generation';
import { newDesignTexts } from '../../domain/jev-design-guard';

const me = '00000000-0000-4000-8000-000000000001';

const family = '00000000-0000-4000-8000-000000000002';

const snackCategory = '00000000-0000-4000-8000-000000000003';

function household(): DesignContext {
  return designContext({
    userId: me,
    members: [
      { id: me, name: '승환' },
      { id: family, name: '가족' },
    ],
    groupCategories: [{ id: snackCategory, name: '간식', baseCategory: '식비' }],
    today: '2026-10-21',
  });
}

function scriptedModel(...outputs: unknown[]) {
  return vi.fn(async (_completion: DesignCompletion) => {
    if (!outputs.length) throw new Error('The model double ran out of scripted outputs');
    return JSON.stringify(outputs.shift());
  });
}

function design(options: {
  model: ReturnType<typeof scriptedModel>;
  request: string;
  document?: ReturnType<typeof template>;
  now?: () => number;
}) {
  let next = 0;

  return generateDesign({
    model: options.model,
    context: household(),
    request: options.request,
    document: options.document ?? template('paper'),
    createId: () => `00000000-0000-4000-8000-1000000000${String(++next).padStart(2, '0')}`,
    now: options.now ?? (() => 0),
  });
}

function notePlan() {
  return {
    actions: [
      {
        op: 'appendWidget',
        index: null,
        value: null,
        widget: {
          kind: 'note',
          title: '모델이 바꾼 제목',
          content: '모델이 바꾼 내용',
          width: 'half',
          color: '#FFF2CC',
          rotation: 3,
          budget: null,
          query: {
            period: 'this-month',
            from: null,
            to: null,
            recorder: 'all',
            category: null,
            merchant: null,
          },
        },
      },
    ],
  };
}

it('applies a theme edit without regenerating ids or changing unrequested widgets', async () => {
  const document = template('paper');
  const result = await design({
    model: scriptedModel({
      actions: [{ op: 'setTheme', index: null, value: 'peach', widget: null }],
    }),
    request: '복숭아 테마',
    document,
  });

  expect(result.theme).toBe('peach');
  expect(result.widgets).toEqual(document.widgets);
});

it('offers the model only household aliases and the existing widget indexes in its grammar', async () => {
  const model = scriptedModel({
    actions: [{ op: 'setTheme', index: null, value: 'peach', widget: null }],
  });
  await design({ model, request: '복숭아', document: template('paper') });

  const [completion] = model.mock.calls[0];
  expect(completion.grammar).toContain('"\\"member1\\""');
  expect(completion.grammar).toContain('"\\"group0\\""');
  expect(completion.grammar).not.toContain(family);
  expect(completion.grammar).toContain('"\\"index\\"" ":" ( "0" | "1" | "2" | "3" | "4" )');
  expect(completion.user).not.toContain(family);
  expect(JSON.parse(completion.user).context.members).toEqual({
    all: '전체',
    me: '나',
    member0: '승환',
    member1: '가족',
  });
});

it('changes only named style properties while preserving filters, text and widget identity', async () => {
  const document = template('paper');
  document.widgets[1].query = {
    period: 'custom',
    from: '2026-08-01',
    to: '2026-08-31',
    ownerId: me,
    consumerId: family,
    category: '식비',
    merchant: '식당',
  };

  const result = await design({
    model: scriptedModel({
      actions: [
        { op: 'setWidgetColor', index: 1, value: '#E8DFF5', widget: null },
        { op: 'setWidgetRotation', index: 1, value: '-3', widget: null },
        { op: 'setWidgetWidth', index: 1, value: 'full', widget: null },
      ],
    }),
    request: '메모 색과 기울기, 크기만 변경',
    document,
  });

  const expected = structuredClone(document);
  Object.assign(expected.widgets[1], { color: '#E8DFF5', rotation: -3, width: 'full' });
  expect(result).toEqual(expected);
});

it.each([
  ['setWidgetColor', 22, '#ffffff'],
  ['setWidgetColor', 1, 'url(evil)'],
  ['setWidgetRotation', 1, 'NaN'],
  ['setWidgetRotation', 1, '9'],
  ['setWidgetRotation', 1, ''],
  ['setWidgetWidth', 1, 'huge'],
] as const)('rejects %s at index %i with value %j', async (op, index, value) => {
  await expect(
    design({
      model: scriptedModel({ actions: [{ op, index, value, widget: null }] }),
      request: '꾸미기',
    }),
  ).rejects.toThrow();
});

it('changes query filters through aliases without recreating the widget', async () => {
  const document = template('paper');
  document.widgets[0].color = '#E8DFF5';

  const query = {
    period: 'this-month',
    from: null,
    to: null,
    recorder: 'all',
    cardHolder: 'me',
    spender: 'all',
    category: '식비',
    groupCategory: 'group0',
    merchant: null,
  };
  const result = await design({
    model: scriptedModel({
      actions: [{ op: 'setWidgetQuery', index: 0, value: null, widget: null, query }],
    }),
    request: '내 카드 간식 조회',
    document,
  });

  const expected = structuredClone(document);
  expected.widgets[0].query = {
    period: 'this-month',
    ownerId: null,
    payerId: me,
    consumerId: null,
    category: '식비',
    groupCategoryId: snackCategory,
    merchant: null,
  };
  expect(result).toEqual(expected);
});

it.each([
  { period: 'all', from: null, to: null, recorder: 'outsider', category: null, merchant: null },
  {
    period: 'all',
    from: null,
    to: null,
    recorder: 'all',
    category: '식비',
    groupCategory: 'missing',
    merchant: null,
  },
])('rejects invented people or categories: %j', async query => {
  await expect(
    design({
      model: scriptedModel({
        actions: [{ op: 'setWidgetQuery', index: 0, value: null, widget: null, query }],
      }),
      request: '조회 변경',
    }),
  ).rejects.toThrow();
});

it('rejects executable widgets and output that is not JSON', async () => {
  await expect(
    design({
      model: scriptedModel({
        title: '악성',
        theme: 'paper',
        font: 'sans',
        widgets: [{ kind: 'html', content: '<script>alert(1)</script>' }],
      }),
      request: '변경',
    }),
  ).rejects.toThrow('확인하지 못했어요');

  const broken = vi.fn(async () => '{"actions":[');
  await expect(
    generateDesign({
      model: broken,
      context: household(),
      request: '변경',
      document: template('paper'),
      createId: () => me,
      now: () => 0,
    }),
  ).rejects.toThrow('확인하지 못했어요');
});

it('copies explicitly requested note text through a second, shorter completion', async () => {
  const model = scriptedModel(notePlan(), { title: '작은 약속', content: '집밥 두 번' });
  const document = template('paper');
  const result = await design({
    model,
    request: '제목 작은 약속, 내용 집밥 두 번 메모를 추가해',
    document,
  });

  expect(result.widgets.slice(0, 5)).toEqual(document.widgets);
  expect(result.widgets.at(-1)).toMatchObject({
    title: '작은 약속',
    content: '집밥 두 번',
    rotation: 3,
  });
  expect(model).toHaveBeenCalledTimes(2);
  expect(model.mock.calls[1][0].user).toBe('제목 작은 약속, 내용 집밥 두 번 메모를 추가해');
});

it('rejects copied note text the user did not type', async () => {
  await expect(
    design({
      model: scriptedModel(notePlan(), { title: '요청에 없는 말', content: '' }),
      request: '메모 추가',
    }),
  ).rejects.toThrow('요청 문구');
});

it('normalizes compact notes to decorative widgets while keeping the literal-copy check', async () => {
  const note = {
    title: '모델 제목',
    content: '모델 본문',
    width: 'half',
    color: '#FFF2CC',
    rotation: 3,
  };
  const result = await design({
    model: scriptedModel(
      { actions: [{ op: 'appendNote', note }] },
      { title: '휴식', content: '수고했어' },
    ),
    request: '제목 휴식 내용 수고했어',
  });

  expect(result.widgets[5]).toMatchObject({
    kind: 'note',
    title: '휴식',
    content: '수고했어',
    budget: null,
    query: { period: 'all', ownerId: null, category: null, merchant: null },
  });
});

it.each([
  { query: { ownerId: 'outside' } },
  { color: 'url(https://example.test)' },
  { rotation: 9 },
  { kind: 'html' },
])('rejects unsafe compact note fields before a copy: %j', async extra => {
  const model = scriptedModel({
    actions: [
      {
        op: 'appendNote',
        note: {
          title: '휴식',
          content: '수고했어',
          width: 'half',
          color: '#FFF2CC',
          rotation: 0,
          ...extra,
        },
      },
    ],
  });
  await expect(design({ model, request: '메모 추가' })).rejects.toThrow();
  expect(model).toHaveBeenCalledTimes(1);
});

function multipleNotePlan() {
  return { actions: [...notePlan().actions, ...notePlan().actions] };
}

it('maps multiple literal notes by target alias in one copy completion', async () => {
  const model = scriptedModel(multipleNotePlan(), {
    notes: [
      { target: 'note1', title: '휴식', content: '수고했어' },
      { target: 'note0', title: '장보기', content: '우유' },
    ],
  });
  const document = template('paper');
  const original = structuredClone(document);
  const result = await design({
    model,
    request: '제목 장보기 내용 우유, 제목 휴식 내용 수고했어',
    document,
  });

  expect(document).toEqual(original);
  expect(
    result.widgets.slice(5).map(widget => ({ title: widget.title, content: widget.content })),
  ).toEqual([
    { title: '장보기', content: '우유' },
    { title: '휴식', content: '수고했어' },
  ]);
  expect(model).toHaveBeenCalledTimes(2);
});

it.each(['duplicate', 'invented', 'missing', 'unknown'])(
  'rejects %s multi-note copies without mutating the input',
  async kind => {
    const notes = [
      { target: 'note0', title: '장보기', content: '우유' },
      { target: 'note1', title: '휴식', content: '수고했어' },
    ];

    if (kind === 'duplicate') notes[1].target = 'note0';
    if (kind === 'invented') notes[1].content = '원문에 없는 내용';
    if (kind === 'missing') notes.pop();
    if (kind === 'unknown') notes[1].target = 'note99';

    const document = template('paper');
    const original = structuredClone(document);
    await expect(
      design({
        model: scriptedModel(multipleNotePlan(), { notes }),
        request: '장보기 우유 휴식 수고했어',
        document,
      }),
    ).rejects.toThrow();
    expect(document).toEqual(original);
  },
);

it('stops before a multi-note copy when the total time budget is spent', async () => {
  let clock = 0;
  const model = vi.fn(async () => {
    clock += 180001;
    return JSON.stringify(multipleNotePlan());
  });

  await expect(design({ model, request: '휴식 산책', now: () => clock })).rejects.toThrow(
    '시간이 오래',
  );
  expect(model).toHaveBeenCalledTimes(1);
});

const titleRequest = '복숭아 테마와 손글씨 글꼴로 바꾸고 제목을 봄 소비 다이어리로 해 줘';

it('sets the title the request names, word for word, when the model echoes the whole request as the title', async () => {
  const document = template('paper');
  const result = await design({
    model: scriptedModel({
      actions: [
        { op: 'setTheme', index: null, value: 'peach', widget: null },
        { op: 'setFont', index: null, value: 'hand', widget: null },
        { op: 'setTitle', index: null, value: titleRequest, widget: null },
      ],
    }),
    request: titleRequest,
    document,
  });

  expect(result).toMatchObject({ theme: 'peach', font: 'hand', title: '봄 소비 다이어리' });
  expect(newDesignTexts(document, result)).toEqual([
    { source: 'diary_title', text: '봄 소비 다이어리' },
  ]);
});

const titleClauseNote = (text: { title: string; content: string }) => ({
  op: 'appendNote',
  note: { ...text, width: 'half', color: '#FFF2CC', rotation: 0 },
});

it.each([
  {
    where: 'note body',
    note: { title: '봄 메모', content: titleRequest },
    kept: { title: '봄 메모', content: '' },
  },
  {
    where: 'note title',
    note: { title: titleRequest, content: '' },
    kept: { title: '봄 소비 다이어리', content: '' },
  },
  {
    where: 'note the copy step fills',
    note: { title: '봄 소비 다이어리', content: '' },
    kept: { title: '봄 소비 다이어리', content: '' },
  },
  {
    where: 'clause in a note',
    note: { title: '제목을 봄 소비 다이어리로 해 줘', content: '' },
    kept: { title: '봄 소비 다이어리', content: '' },
  },
])(
  'sets the named title and keeps the note without the echo when the model puts the request in a $where',
  async ({ note, kept }) => {
    const document = template('paper');
    const result = await design({
      model: scriptedModel(
        {
          actions: [
            { op: 'setTheme', index: null, value: 'peach', widget: null },
            { op: 'setFont', index: null, value: 'hand', widget: null },
            titleClauseNote(note),
          ],
        },
        { title: '', content: titleRequest },
      ),
      request: titleRequest,
      document,
    });

    expect(result).toMatchObject({ theme: 'peach', font: 'hand', title: '봄 소비 다이어리' });
    expect(result.widgets).toHaveLength(document.widgets.length + 1);
    expect(result.widgets.at(-1)).toMatchObject({ kind: 'note', ...kept });
    expect(newDesignTexts(document, result).map(({ text }) => text)).not.toContain(titleRequest);
  },
);

it.each([
  {
    request: '메모에 "봄 소비 다이어리 시작"이라고 쓰고 제목을 "봄 소비 다이어리"로 해 줘',
    note: { title: '메모', content: '봄 소비 다이어리 시작' },
  },
  {
    request: '"봄 소비 다이어리 첫날" 메모를 추가하고 제목을 "봄 소비 다이어리"로 해 줘',
    note: { title: '봄 소비 다이어리 첫날', content: '' },
  },
])('keeps a requested note that contains the named title: $request', async ({ request, note }) => {
  const result = await design({
    model: scriptedModel({
      actions: [
        titleClauseNote(note),
        { op: 'setTitle', index: null, value: '봄 소비 다이어리', widget: null },
      ],
    }),
    request,
  });

  expect(result.title).toBe('봄 소비 다이어리');
  expect(result.widgets.at(-1)).toMatchObject({ kind: 'note', ...note });
});

it('keeps a requested chart whose planned title echoes the title clause, under the named title', async () => {
  const document = template('paper');
  const result = await design({
    model: scriptedModel({
      actions: [
        {
          op: 'appendWidget',
          index: null,
          value: null,
          widget: {
            kind: 'bars',
            title: '카페 소비 기록으로',
            content: '',
            width: 'half',
            color: '#FFFFFF',
            rotation: 0,
            budget: null,
            query: {
              period: 'this-month',
              from: null,
              to: null,
              recorder: 'all',
              category: '카페',
              merchant: null,
            },
          },
        },
      ],
    }),
    request: '카페 차트를 넣어서 제목을 카페 소비 기록으로 해 줘',
    document,
  });

  expect(result.title).toBe('카페 소비 기록');
  expect(result.widgets).toHaveLength(document.widgets.length + 1);
  expect(result.widgets.at(-1)).toMatchObject({
    kind: 'bars',
    title: '카페 소비 기록',
    query: { category: '카페' },
  });
});

it('keeps a requested note that continues past the title and its particle', async () => {
  const request =
    '메모에 "봄 소비 다이어리로 아껴 보자"라고 쓰고 제목을 "봄 소비 다이어리"로 해 줘';
  const note = { title: '메모', content: '봄 소비 다이어리로 아껴 보자' };
  const result = await design({
    model: scriptedModel({
      actions: [
        titleClauseNote(note),
        { op: 'setTitle', index: null, value: '봄 소비 다이어리', widget: null },
      ],
    }),
    request,
  });

  expect(result.widgets.at(-1)).toMatchObject({ kind: 'note', ...note });
});

it('finds the echo at the title clause when the title also appears earlier in the request', async () => {
  const request = '봄 소비 다이어리 시작 메모를 넣고 제목을 봄 소비 다이어리로 해 줘';
  const result = await design({
    model: scriptedModel(
      { actions: [titleClauseNote({ title: '봄 소비 다이어리 시작', content: request })] },
      { title: '', content: request },
    ),
    request,
  });

  expect(result.title).toBe('봄 소비 다이어리');
  expect(result.widgets.at(-1)).toMatchObject({ title: '봄 소비 다이어리 시작', content: '' });
});

it('lets the copy step fill a note whose planned title echoed the title clause', async () => {
  const request = '메모에 "점심 아끼기"라고 쓰고 제목을 "외식 줄이기"로 해 줘';
  const model = scriptedModel(
    { actions: [titleClauseNote({ title: '제목을 "외식 줄이기"로', content: '' })] },
    { title: '', content: '점심 아끼기' },
  );
  const result = await design({ model, request });

  expect(model).toHaveBeenCalledTimes(2);
  expect(result.title).toBe('외식 줄이기');
  expect(result.widgets.at(-1)).toMatchObject({ kind: 'note', content: '점심 아끼기' });
});

it('clears a merchant filter that echoes the title clause and keeps the widget and its other filters', async () => {
  const request = '카페 차트를 넣고 첫 위젯은 카페만 보여 주고 제목을 봄 소비 다이어리로 해 줘';
  const query = {
    period: 'this-month',
    from: null,
    to: null,
    recorder: 'all',
    category: '카페',
    merchant: '제목을 봄 소비 다이어리로',
  };
  const document = template('paper');
  const result = await design({
    model: scriptedModel({
      actions: [
        {
          op: 'appendWidget',
          index: null,
          value: null,
          widget: {
            kind: 'bars',
            title: '카페 차트',
            content: '',
            width: 'half',
            color: '#FFFFFF',
            rotation: 0,
            budget: null,
            query,
          },
        },
        { op: 'setWidgetQuery', index: 0, value: null, widget: null, query },
      ],
    }),
    request,
    document,
  });

  expect(result.title).toBe('봄 소비 다이어리');
  expect(result.widgets).toHaveLength(document.widgets.length + 1);
  for (const widget of [result.widgets[0], result.widgets.at(-1)])
    expect(widget?.query).toMatchObject({ category: '카페', merchant: null });
  expect(result.widgets.at(-1)).toMatchObject({ kind: 'bars', title: '카페 차트' });
});

it('keeps a requested note whose body echoes the request, without the echo', async () => {
  const request = '메모를 추가하고 제목을 봄 소비 다이어리로 해 줘';
  const result = await design({
    model: scriptedModel(
      { actions: [titleClauseNote({ title: '메모', content: request })] },
      { title: '', content: request },
    ),
    request,
  });

  expect(result.title).toBe('봄 소비 다이어리');
  expect(result.widgets.at(-1)).toMatchObject({ kind: 'note', title: '메모', content: '' });
});

it('copies the named title out of an echo the model respaced', async () => {
  const result = await design({
    model: scriptedModel({
      actions: [
        {
          op: 'setTitle',
          index: null,
          value: '복숭아 테마와 손글씨 글꼴로 바꾸고 제목을 봄 소비 다이어리로 해줘.',
          widget: null,
        },
      ],
    }),
    request: titleRequest,
  });

  expect(result.title).toBe('봄 소비 다이어리');
});

it.each([
  {
    request: '메모를 추가하고 제목을 "외식 줄이기"로 해 줘',
    note: { title: '외식 줄이기', content: '' },
  },
  {
    request: '봄 메모를 넣어서 제목을 봄 소비 다이어리로 해 줘',
    note: { title: '봄 소비 다이어리', content: '봄 메모' },
  },
])('keeps a planned note that only names the title in $request', async ({ request, note }) => {
  const document = template('paper');
  const result = await design({
    model: scriptedModel({ actions: [titleClauseNote(note)] }, note),
    request,
    document,
  });

  expect(result.title).toBe(document.title);
  expect(result.widgets.at(-1)).toMatchObject({ kind: 'note', ...note });
});

it('keeps a note the request names beside a title clause the model echoed', async () => {
  const request = '메모에 "외식 줄이기"라고 쓰고 제목을 봄 소비 다이어리로 해 줘';
  const document = template('paper');
  const result = await design({
    model: scriptedModel({
      actions: [
        titleClauseNote({ title: '메모', content: '외식 줄이기' }),
        { op: 'setTitle', index: null, value: request, widget: null },
      ],
    }),
    request,
    document,
  });

  expect(result.title).toBe('봄 소비 다이어리');
  expect(result.widgets.at(-1)).toMatchObject({ kind: 'note', content: '외식 줄이기' });
});

it.each([
  { request: '제목은 "우리 집 장부"로 바꿔 줘', title: '우리 집 장부' },
  { request: '다이어리 제목을 겨울 기록으로 정해 줘', title: '겨울 기록' },
  { request: '테마는 봄으로 바꾸고 제목은 "봄"으로 해 줘.', title: '봄' },
  { request: '제목을 새해 다짐 노트로 바꿔 줄래?', title: '새해 다짐 노트' },
  { request: '제목을 봄 소비 다이어리로 해 줘요', title: '봄 소비 다이어리' },
  { request: '테마는 봄, 제목은 "봄 기록"으로 해 줘', title: '봄 기록' },
  { request: '가계부 제목을 우리 집 가계부로 해 줘', title: '우리 집 가계부' },
  { request: '제목을 봄날 소비 기록이라고 해 줘', title: '봄날 소비 기록' },
])('copies the title named in $request out of an echo', async ({ request, title }) => {
  const result = await design({
    model: scriptedModel({
      actions: [{ op: 'setTitle', index: null, value: request, widget: null }],
    }),
    request,
  });

  expect(result.title).toBe(title);
});

it.each([
  { request: '제목을 영어로 바꿔 줘', modelTitle: '봄빛 소비 일기' },
  { request: '제목을 귀여운 걸로 바꿔 줘', modelTitle: '귀여운 걸로 가득한 다이어리' },
  { request: '제목을 봄 느낌으로 바꿔 줘', modelTitle: '봄 느낌 가득한 소비 일기' },
  { request: '제목은 그대로 두고 테마를 봄으로 바꿔 줘', modelTitle: '봄빛 소비 일기' },
  { request: '봄 느낌 나는 제목으로 바꿔 줘', modelTitle: '봄빛 소비 일기' },
  { request: '제목을 바로 하루 기록으로 해 줘', modelTitle: '바로 하루 기록' },
  ...[
    '제목을 원래대로 해 줘',
    '제목은 마음대로 정해 줘',
    '제목을 귀여운 걸로 바꿔 줘',
    '제목을 다른 걸로 바꿔 줘',
    '제목을 더 짧은 것으로 바꿔 줘',
    '제목을 반말로 바꿔 줘',
    '제목을 영어로 바꿔 줘',
    '제목을 봄 느낌으로 바꿔 줘',
    '제목을 따뜻한 분위기로 바꿔 줘',
    '제목을 다른 이름으로 바꿔 줘',
    '제목을 더 귀여운 이름으로 바꿔 줘',
    '제목을 원래 제목으로 해 줘',
    '제목을 영어 제목으로 바꿔 줘',
    '제목을 큰 글씨로 바꿔 줘',
    '제목을 한 단어로 해 줘',
    '제목을 처음 상태로 해 줘',
    '제목을 우리 가족 이름으로 해 줘',
    '제목을 다른 다이어리로 바꿔 줘',
    '제목을 다시 가계부로 바꿔 줘',
    '제목을 그냥 다이어리로 해 줘',
    '제목을 차라리 일기로 해 줘',
    '제목을 이번엔 겨울 기록으로 해 줘',
    '제목을 꼭 우리 집 가계부로 해 줘',
    '제목을 그냥 봄이라고 해 줘',
    '제목을 아무거나라고 해 줘',
    '제목을 뭐라고 해 줘',
    '제목을 우리 집 고양이라고 해 줘',
    '제목을 우리 집 가계부으로 해 줘',
    '제목을 영어로 된 다이어리로 바꿔 줘',
    '제목을 한글로 쓴 가계부로 해 줘',
    '제목을 반말로 된 일기로 해 줘',
    '제목을 테마랑 비슷한 다이어리로 해 줘',
    '제목을 봄 다이어리로 해 주지 마',
    '제목을 이 다이어리로 해 줘',
    '제목을 그 가계부로 해 줘',
    '제목을 저 기록으로 해 줘',
    '제목을 지금 다이어리로 해 줘',
    '제목을 기존 가계부로 해 줘',
    '제목을 현재 다이어리로 해 줘',
    '제목을 봄 다이어리로 해 주진 마',
    '제목을 봄 다이어리로 해 주면 안 돼',
    '제목을 봄 다이어리로 하고 싶지 않아',
    '제목을 봄 다이어리로 바꾸고 싶지 않아',
    '제목을 "봄"으로 해 주진 마',
    '제목을 새해 다짐 노트로 하고 테마는 봄으로 바꿔 줘',
    '제목을 테마와 비슷한 다이어리로 해 줘',
    '제목을 봄 다이어리나 여름 다이어리로 해 줘',
    '제목을 봄 다이어리 대신 여름 다이어리로 해 줘',
    '제목을 봄 다이어리보다 예쁜 다이어리로 해 줘',
    '제목을 봄 다이어리처럼 예쁜 다이어리로 해 줘',
    '제목을 엄마가 좋아할 다이어리로 해 줘',
    '부제목을 봄 다이어리로 해 줘',
    '메모 제목을 봄 다이어리로 해 줘',
    '위젯 제목을 이번 달 가계부로 바꿔 줘',
    '차트 제목을 카페 소비 기록으로 해 줘',
    '노트 제목을 장보기 노트로 해 줘',
    '메모 제목은 "장보기"로 해 줘',
    '제목을 우리 아이라고 해 줘',
    '제목을 로맨틱 가계부라고 해 줘',
    '제목을 Spring Journal이라고 해 줘',
    '제목을 봄 대신 여름 다이어리로 해 줘',
    '제목을 봄 아니 여름 다이어리로 해 줘',
    '제목을 봄 아니면 여름 다이어리라고 해 줘',
    '제목을 귀찮으면 그냥 가계부라고 해 줘',
  ].map(request => ({ request, modelTitle: request })),
])("keeps the model's own title $modelTitle for $request", async ({ request, modelTitle }) => {
  const result = await design({
    model: scriptedModel({
      actions: [{ op: 'setTitle', index: null, value: modelTitle, widget: null }],
    }),
    request,
  });

  expect(result.title).toBe(modelTitle);
});

it.each([
  '제목은 그대로 두고 테마를 봄으로 바꿔 줘',
  '제목은 그대로 두면서 테마는 봄으로 바꿔 줘',
  '제목은 그대로 둔 채로 테마는 봄으로 바꿔 줘',
  '제목은 유지하되 테마는 봄으로 바꿔 줘',
])('leaves a clause-spanning request echo to the review: %s', async request => {
  const result = await design({
    model: scriptedModel({
      actions: [{ op: 'setTitle', index: null, value: request, widget: null }],
    }),
    request,
  });

  expect(result.title).toBe(request);
});

it('refuses an oversized model input before running the model', async () => {
  const model = scriptedModel();
  await expect(design({ model, request: '가'.repeat(17000) })).rejects.toThrow('너무 길어요');
  expect(model).not.toHaveBeenCalled();
});

it("keeps the plan within the Android plugin's 1400-token cap", () => {
  const androidMaxTokens = 1400;
  expect(designPlanMaxTokens).toBeLessThanOrEqual(androidMaxTokens);
});

function withListedReceipt(document: ReturnType<typeof template>) {
  return {
    ...document,
    widgets: document.widgets.map(widget =>
      widget.kind === 'receipt'
        ? { ...widget, measure: 'sum' as const, rowLimit: 3, totalScope: 'listed' as const }
        : widget,
    ),
  };
}

function receiptReplacement(index: number, kind: 'receipt' | 'note') {
  return {
    actions: [
      {
        op: 'replaceWidget',
        index,
        value: null,
        widget: { ...notePlan().actions[0].widget, kind, title: '카페 영수증', content: '' },
      },
    ],
  };
}

it('keeps a receipt’s rows and total when the planner replaces it with another receipt', async () => {
  const document = withListedReceipt(template('paper'));
  const index = document.widgets.findIndex(widget => widget.kind === 'receipt');

  const same = await design({
    model: scriptedModel(receiptReplacement(index, 'receipt'), {
      title: '카페 영수증',
      content: '',
    }),
    request: '영수증 제목을 카페 영수증으로 바꿔줘',
    document,
  });
  expect(same.widgets[index]).toMatchObject({
    kind: 'receipt',
    title: '카페 영수증',
    measure: 'sum',
    rowLimit: 3,
    totalScope: 'listed',
  });

  const other = await design({
    model: scriptedModel(receiptReplacement(index, 'note'), { title: '카페 영수증', content: '' }),
    request: '영수증 자리에 카페 영수증 메모를 넣어줘',
    document,
  });
  expect(other.widgets[index].kind).toBe('note');
  expect(other.widgets[index]).not.toHaveProperty('measure');
  expect(other.widgets[index]).not.toHaveProperty('rowLimit');
  expect(other.widgets[index]).not.toHaveProperty('totalScope');
});

function receiptIndex(document: ReturnType<typeof template>): number {
  return document.widgets.findIndex(widget => widget.kind === 'receipt');
}

const plannerInputSchema = z.object({
  current: z.object({ widgets: z.array(z.record(z.string(), z.unknown())) }),
});

function plannedInput(model: ReturnType<typeof scriptedModel>) {
  return plannerInputSchema.parse(JSON.parse(model.mock.calls[0][0].user));
}

it('shows the planner each widget’s measure and receipt fields, resolved, only on kinds that read them', async () => {
  const theme = { actions: [{ op: 'setTheme', index: null, value: 'peach', widget: null }] };
  const plain = scriptedModel(theme);
  const listed = scriptedModel(theme);

  await design({ model: plain, request: '복숭아 테마', document: template('paper') });
  await design({
    model: listed,
    request: '복숭아 테마',
    document: withListedReceipt(template('paper')),
  });

  const fields = (widget: Record<string, unknown>) => ({
    kind: widget.kind,
    measure: widget.measure,
    rowLimit: widget.rowLimit,
    totalScope: widget.totalScope,
  });
  expect(plannedInput(plain).current.widgets.map(fields)).toEqual([
    { kind: 'total', measure: 'sum' },
    { kind: 'note' },
    { kind: 'calendar', measure: 'sum' },
    { kind: 'bars', measure: 'sum' },
    { kind: 'receipt', rowLimit: 8, totalScope: 'period' },
  ]);
  expect(plannedInput(listed).current.widgets.map(fields).at(-1)).toEqual({
    kind: 'receipt',
    measure: undefined,
    rowLimit: 3,
    totalScope: 'listed',
  });
});

it('sets a receipt’s rows and total and a total’s measure, keeping every other field', async () => {
  const document = template('paper');
  const index = receiptIndex(document);
  const result = await design({
    model: scriptedModel({
      actions: [
        { op: 'setWidgetRowLimit', index, value: 5, widget: null },
        { op: 'setWidgetTotalScope', index, value: 'listed', widget: null },
        { op: 'setWidgetMeasure', index: 0, value: 'count', widget: null },
      ],
    }),
    request: '영수증에 5줄만 보여주고 그 5줄 합계를 보여줘, 합계는 건수로',
    document,
  });

  expect(result.widgets[index]).toEqual({
    ...document.widgets[index],
    rowLimit: 5,
    totalScope: 'listed',
  });
  expect(result.widgets[0]).toEqual({ ...document.widgets[0], measure: 'count' });
});

it('adds rows to what the receipt shows now', async () => {
  const document = withListedReceipt(template('paper'));
  const index = receiptIndex(document);
  const model = scriptedModel({
    actions: [{ op: 'setWidgetRowLimit', index, value: 6, widget: null }],
  });

  const result = await design({ model, request: '영수증에 3줄 더 보여줘', document });

  expect(plannedInput(model).current.widgets[index]).toMatchObject({ rowLimit: 3 });
  expect(result.widgets[index]).toMatchObject({ rowLimit: 6, totalScope: 'listed' });
});

it.each([
  {
    case: 'a row limit above 20',
    op: 'setWidgetRowLimit',
    kind: 'receipt',
    value: 21,
    message: '영수증 줄 수를 확인해 주세요.',
  },
  {
    case: 'a row limit of 0',
    op: 'setWidgetRowLimit',
    kind: 'receipt',
    value: 0,
    message: '영수증 줄 수를 확인해 주세요.',
  },
  {
    case: 'a fractional row limit',
    op: 'setWidgetRowLimit',
    kind: 'receipt',
    value: 2.5,
    message: '영수증 줄 수를 확인해 주세요.',
  },
  {
    case: 'a row limit as text',
    op: 'setWidgetRowLimit',
    kind: 'receipt',
    value: '5',
    message: '영수증 줄 수를 확인해 주세요.',
  },
  {
    case: 'an unknown measure',
    op: 'setWidgetMeasure',
    kind: 'total',
    value: 'average',
    message: '보여줄 값을 확인해 주세요.',
  },
  {
    case: 'an unknown receipt total',
    op: 'setWidgetTotalScope',
    kind: 'receipt',
    value: 'month',
    message: '영수증 합계 범위를 확인해 주세요.',
  },
  {
    case: 'a row limit on a total',
    op: 'setWidgetRowLimit',
    kind: 'total',
    value: 5,
    message: '이 다이어리 요소에는 없는 설정이에요.',
  },
  {
    case: 'a measure on a receipt',
    op: 'setWidgetMeasure',
    kind: 'receipt',
    value: 'count',
    message: '이 다이어리 요소에는 없는 설정이에요.',
  },
  {
    case: 'a receipt total on a note',
    op: 'setWidgetTotalScope',
    kind: 'note',
    value: 'listed',
    message: '이 다이어리 요소에는 없는 설정이에요.',
  },
])('refuses $case', async ({ op, kind, value, message }) => {
  const document = template('paper');
  const index = document.widgets.findIndex(widget => widget.kind === kind);

  await expect(
    design({
      model: scriptedModel({ actions: [{ op, index, value, widget: null }] }),
      request: '영수증 설정 바꿔줘',
      document,
    }),
  ).rejects.toThrow(message);
});

function appendedReceipt(kind: 'receipt' | 'note', fields: Record<string, unknown>) {
  return {
    actions: [
      {
        op: 'appendWidget',
        index: null,
        value: null,
        widget: {
          ...notePlan().actions[0].widget,
          kind,
          title: '카페 영수증',
          content: '',
          ...fields,
        },
      },
    ],
  };
}

it('creates a receipt with its own rows and total, and drops fields a kind never reads', async () => {
  const receipt = await design({
    model: scriptedModel(appendedReceipt('receipt', { rowLimit: 5, totalScope: 'listed' })),
    request: '5줄짜리 카페 영수증을 추가하고 그 5줄 합계를 보여줘',
  });
  expect(receipt.widgets.at(-1)).toMatchObject({
    kind: 'receipt',
    rowLimit: 5,
    totalScope: 'listed',
  });
  expect(receipt.widgets.at(-1)).not.toHaveProperty('measure');

  const note = await design({
    model: scriptedModel(appendedReceipt('note', { rowLimit: 5, measure: 'count' }), {
      title: '카페 영수증',
      content: '',
    }),
    request: '카페 영수증 메모를 추가해줘',
  });
  expect(note.widgets.at(-1)?.kind).toBe('note');
  expect(note.widgets.at(-1)).not.toHaveProperty('rowLimit');
  expect(note.widgets.at(-1)).not.toHaveProperty('measure');
});

it('refuses a new receipt whose row limit is out of range', async () => {
  await expect(
    design({
      model: scriptedModel(appendedReceipt('receipt', { rowLimit: 21 })),
      request: '카페 영수증 추가해줘',
    }),
  ).rejects.toThrow('만든 디자인을 확인하지 못했어요.');
});

it('lets a same-kind replacement change a receipt’s rows, and keeps the stored shape when it only restates them', async () => {
  const plainDocument = template('paper');
  const index = receiptIndex(plainDocument);
  const replacement = (fields: Record<string, unknown>) => {
    const plan = receiptReplacement(index, 'receipt');
    return {
      actions: [{ ...plan.actions[0], widget: { ...plan.actions[0].widget, ...fields } }],
    };
  };
  const copy = { title: '카페 영수증', content: '' };

  const restated = await design({
    model: scriptedModel(replacement({ rowLimit: 8, totalScope: 'period' }), copy),
    request: '영수증 제목을 카페 영수증으로 바꿔줘',
    document: plainDocument,
  });
  expect(restated.widgets[index]).not.toHaveProperty('rowLimit');
  expect(restated.widgets[index]).not.toHaveProperty('totalScope');

  const changed = await design({
    model: scriptedModel(replacement({ rowLimit: 5 }), copy),
    request: '영수증 제목을 카페 영수증으로 바꾸고 5줄만 보여줘',
    document: withListedReceipt(plainDocument),
  });
  expect(changed.widgets[index]).toMatchObject({ rowLimit: 5, totalScope: 'listed' });
});

it('keeps rows an earlier action set when a later replacement of the same receipt leaves them out', async () => {
  const document = template('paper');
  const index = receiptIndex(document);
  const plan = receiptReplacement(index, 'receipt');

  const result = await design({
    model: scriptedModel(
      {
        actions: [{ op: 'setWidgetRowLimit', index, value: 5, widget: null }, ...plan.actions],
      },
      { title: '카페 영수증', content: '' },
    ),
    request: '영수증 제목을 카페 영수증으로 바꾸고 5줄만 보여줘',
    document,
  });

  expect(result.widgets[index]).toMatchObject({ title: '카페 영수증', rowLimit: 5 });
});

it('keeps rows an earlier action set when a later replacement restates the rows the planner was shown', async () => {
  const document = template('paper');
  const index = receiptIndex(document);
  const plan = receiptReplacement(index, 'receipt');

  const result = await design({
    model: scriptedModel(
      {
        actions: [
          { op: 'setWidgetRowLimit', index, value: 5, widget: null },
          {
            ...plan.actions[0],
            widget: { ...plan.actions[0].widget, rowLimit: 8, totalScope: 'period' },
          },
        ],
      },
      { title: '카페 영수증', content: '' },
    ),
    request: '영수증 제목을 카페 영수증으로 바꾸고 5줄만 보여줘',
    document,
  });

  expect(result.widgets[index]).toMatchObject({ title: '카페 영수증', rowLimit: 5 });
  expect(result.widgets[index]).not.toHaveProperty('totalScope');
});
