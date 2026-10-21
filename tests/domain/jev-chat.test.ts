import { describe, expect, it } from 'vitest';
import {
  chatQuestions,
  chatTitle,
  findChatCandidates,
  readChatPlan,
  type ChatCandidates,
} from '../../domain/jev-chat';
import type { JevAnswerReader } from '../../domain/jev-model';

const household = {
  today: '2026-10-21',
  members: [
    { alias: 'member0', name: '승환' },
    { alias: 'member1', name: '가족' },
  ],
  groupCategories: [{ alias: 'group0', name: '아이 간식' }],
};

function answers(choices: Record<string, string>, answerable = 0.9): JevAnswerReader {
  return {
    noul: () => answerable,
    choice: name => {
      const choice = choices[name];
      if (choice === undefined) throw new Error(`no answer for ${name}`);
      return choice;
    },
  };
}

const empty: ChatCandidates = {
  members: [],
  groupCategories: [],
  merchants: [],
  customRange: null,
};

describe('candidates offered to Jev', () => {
  it('offers only the members, categories and merchants the request names', () => {
    const candidates = findChatCandidates({
      ...household,
      request: '가족이 스타벅스에서 쓴 아이 간식',
    });
    expect(candidates.members).toEqual([{ alias: 'member1', name: '가족' }]);
    expect(candidates.groupCategories).toEqual([{ alias: 'group0', name: '아이 간식' }]);
    expect(candidates.merchants).toEqual([
      '가족이',
      '가족',
      '스타벅스에서',
      '스타벅스',
      '아이',
      '간식',
    ]);
  });

  it('offers typed words as shops without consulting the ledger, minus categories and numbers', () => {
    expect(
      findChatCandidates({ ...household, request: '지난달 카페 정신과 3만원' }).merchants,
    ).toEqual(['지난달', '정신과', '정신']);
  });

  it('builds a custom range from two explicit dates and ignores impossible ones', () => {
    expect(
      findChatCandidates({ ...household, request: '10월 3일부터 2026-09-01까지' }).customRange,
    ).toEqual({ from: '2026-09-01', to: '2026-10-03' });
    expect(
      findChatCandidates({ ...household, request: '2월 30일부터 3월 2일까지' }).customRange,
    ).toBeNull();
    expect(
      findChatCandidates({ ...household, request: '10월 3일에 얼마 썼어' }).customRange,
    ).toEqual({ from: '2026-10-03', to: '2026-10-03' });
    expect(findChatCandidates({ ...household, request: '이번 달 소비' }).customRange).toBeNull();
  });

  it('puts a month-day after today in the previous year', () => {
    expect(
      findChatCandidates({
        ...household,
        today: '2027-01-05',
        request: '12월 28일부터 1월 3일까지',
      }).customRange,
    ).toEqual({ from: '2026-12-28', to: '2027-01-03' });
  });
});

describe('questions', () => {
  it('asks optional filters only when there is something to choose', () => {
    expect(Object.keys(chatQuestions(empty))).toEqual([
      'answerable',
      'period',
      'kind',
      'category',
      'person',
      'role',
    ]);
    expect(chatQuestions(empty).period).toMatchObject({
      criteria: expect.not.objectContaining({ custom: expect.anything() }),
    });
    expect(
      chatQuestions({ ...empty, customRange: { from: '2026-09-01', to: '2026-09-30' } }).period,
    ).toMatchObject({
      criteria: expect.objectContaining({ custom: expect.stringContaining('2026-09-01') }),
    });
  });
});

describe('reading answers', () => {
  const base = {
    period: 'this-month',
    kind: 'bars',
    category: '카페',
    person: 'me',
    role: 'spender',
  };

  it('maps none to no filter and keeps the offered aliases', () => {
    expect(readChatPlan(answers(base), empty)).toEqual({
      answerable: true,
      kind: 'bars',
      query: {
        period: 'this-month',
        from: null,
        to: null,
        recorder: 'all',
        cardHolder: 'all',
        spender: 'me',
        category: '카페',
        groupCategory: null,
        merchant: null,
      },
    });
  });

  it('takes custom dates from the request, never from Jev', () => {
    const candidates = { ...empty, customRange: { from: '2026-09-01', to: '2026-09-30' } };
    expect(
      readChatPlan(answers({ ...base, period: 'custom', category: 'none' }), candidates),
    ).toMatchObject({
      query: { period: 'custom', from: '2026-09-01', to: '2026-09-30', category: null },
    });
  });

  it('gives the person only the role the request names', () => {
    expect(readChatPlan(answers({ ...base, role: 'cardHolder' }), empty)).toMatchObject({
      query: { recorder: 'all', cardHolder: 'me', spender: 'all' },
    });
  });

  it('drops the guessed category when a shop is named', () => {
    const candidates = { ...empty, merchants: ['스타벅스'] };
    expect(readChatPlan(answers({ ...base, merchant: '스타벅스' }), candidates)).toMatchObject({
      query: { category: null, merchant: '스타벅스' },
    });
  });

  it('refuses an unclear request', () => {
    expect(readChatPlan(answers(base, 0.2), empty)).toEqual({ answerable: false });
  });
});

it('titles the widget from the plan', () => {
  const query = {
    period: 'custom' as const,
    from: '2026-09-01',
    to: '2026-09-30',
    recorder: 'all',
    cardHolder: 'all',
    spender: 'all',
    category: null,
    groupCategory: null,
    merchant: null,
  };
  expect(chatTitle({ query, kind: 'receipt', subject: '스타벅스' })).toBe(
    '2026-09-01~2026-09-30 스타벅스 내역',
  );
});
