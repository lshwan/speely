// Checks the hand-built GBNF with llama.cpp's own grammar engine; no model file is loaded.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getLlama, type Llama } from 'node-llama-cpp';
import {
  designContext,
  designPlanGrammar,
  multipleNoteCopyGrammar,
  noteCopyGrammar,
} from '../../domain/design-plan';

type GrammarProbe = { _testText(text: string): boolean };

const runtime: { llama?: Llama } = {};

beforeAll(async () => {
  runtime.llama = await getLlama();
}, 30000);

afterAll(async () => {
  await runtime.llama?.dispose();
});

async function accepts(grammar: string): Promise<(value: unknown) => boolean> {
  const { llama } = runtime;
  if (!llama) throw new Error('llama.cpp did not load');
  // The probe is an internal test hook of node-llama-cpp's grammar object.
  const compiled = (await llama.createGrammar({ grammar })) as unknown as GrammarProbe;
  return value => compiled._testText(typeof value === 'string' ? value : JSON.stringify(value));
}

const context = designContext({
  userId: '00000000-0000-4000-8000-000000000001',
  members: [
    { id: '00000000-0000-4000-8000-000000000001', name: '승환' },
    { id: '00000000-0000-4000-8000-000000000002', name: '가족' },
  ],
  groupCategories: [
    { id: '00000000-0000-4000-8000-000000000003', name: '간식', baseCategory: '식비' },
  ],
  today: '2026-10-21',
});

const query = {
  period: 'custom',
  from: '2026-10-01',
  to: '2026-10-21',
  recorder: 'all',
  cardHolder: 'me',
  spender: 'member1',
  category: '식비',
  merchant: null,
  groupCategory: 'group0',
};

const widget = {
  kind: 'gauge',
  title: '간식 예산',
  width: 'full',
  color: '#FFF2CC',
  rotation: -3,
  content: '',
  budget: 200000,
  query,
};

it('accepts every kind of design action for this household', async () => {
  const test = await accepts(designPlanGrammar(context, 5));

  expect(
    test({
      actions: [
        {
          op: 'appendNote',
          note: {
            title: '휴식',
            content: '수고했어 "오늘"\n내일도',
            width: 'half',
            color: '#FFF2CC',
            rotation: 0,
          },
        },
        { op: 'setTheme', index: null, value: 'peach', widget: null },
        { op: 'setFont', index: null, value: 'hand', widget: null },
        { op: 'setTitle', index: null, value: '우리 집 다이어리', widget: null },
        { op: 'setWidgetColor', index: 4, value: '#e8dff5', widget: null },
        { op: 'setWidgetWidth', index: 0, value: 'full', widget: null },
        { op: 'setWidgetRotation', index: 2, value: -8, widget: null },
        { op: 'removeWidget', index: 3, value: null, widget: null },
        { op: 'setWidgetQuery', index: 1, value: null, widget: null, query },
        { op: 'replaceWidget', index: 0, value: null, widget },
        {
          op: 'appendWidget',
          index: null,
          value: null,
          widget: {
            ...widget,
            query: {
              period: 'all',
              from: null,
              to: null,
              recorder: 'me',
              category: null,
              merchant: '스타벅스',
            },
          },
        },
      ],
    }),
  ).toBe(true);
});

it.each([
  ['an alias outside the household', { ...query, spender: 'member9' }],
  ['an unknown group category', { ...query, groupCategory: 'group1' }],
  ['a malformed date', { ...query, from: '2026/10/01' }],
])('refuses %s', async (_case, refused) => {
  const test = await accepts(designPlanGrammar(context, 5));
  expect(
    test({
      actions: [{ op: 'setWidgetQuery', index: 1, value: null, widget: null, query: refused }],
    }),
  ).toBe(false);
});

it.each([
  ['a widget index past the document', { op: 'removeWidget', index: 5, value: null, widget: null }],
  ['an unknown theme', { op: 'setTheme', index: null, value: 'neon', widget: null }],
  [
    'a colour that is not #RRGGBB',
    { op: 'setWidgetColor', index: 0, value: 'url(evil)', widget: null },
  ],
  ['a rotation beyond 8', { op: 'setWidgetRotation', index: 0, value: 9, widget: null }],
  [
    'an executable widget kind',
    { op: 'appendWidget', index: null, value: null, widget: { ...widget, kind: 'html' } },
  ],
  ['a replacement without a widget', { op: 'replaceWidget', index: 0, value: null, widget: null }],
  [
    'a title longer than 60 characters',
    { op: 'setTitle', index: null, value: '가'.repeat(61), widget: null },
  ],
])('refuses %s', async (_case, action) => {
  const test = await accepts(designPlanGrammar(context, 5));
  expect(test({ actions: [action] })).toBe(false);
});

it('refuses an empty plan, more than 12 actions and trailing text', async () => {
  const test = await accepts(designPlanGrammar(context, 5));
  const theme = { op: 'setTheme', index: null, value: 'sage', widget: null };

  expect(test({ actions: [] })).toBe(false);
  expect(test({ actions: Array.from({ length: 12 }, () => theme) })).toBe(true);
  expect(test({ actions: Array.from({ length: 13 }, () => theme) })).toBe(false);
  expect(test(JSON.stringify({ actions: [theme] }) + '\n')).toBe(false);
});

it('omits group-category aliases for a household without shared categories', async () => {
  const test = await accepts(designPlanGrammar({ ...context, categories: new Map() }, 1));
  const action = { op: 'setWidgetQuery', index: 0, value: null, widget: null };

  expect(test({ actions: [{ ...action, query: { ...query, groupCategory: null } }] })).toBe(true);
  expect(test({ actions: [{ ...action, query }] })).toBe(false);
});

it('lets the copy grammars use normal JSON spacing but only the offered note targets', async () => {
  const single = await accepts(noteCopyGrammar());
  expect(single('{"title": "휴식", "content": ""}')).toBe(true);
  expect(single('{"title":"휴식","content":"수고했어","extra":1}')).toBe(false);

  const multiple = await accepts(multipleNoteCopyGrammar(['note0', 'note1']));
  expect(
    multiple({
      notes: [
        { target: 'note1', title: '휴식', content: '' },
        { target: 'note0', title: '장보기', content: '우유' },
      ],
    }),
  ).toBe(true);
  expect(multiple({ notes: [{ target: 'note0', title: '휴식', content: '' }] })).toBe(false);
  expect(
    multiple({
      notes: [
        { target: 'note2', title: '휴식', content: '' },
        { target: 'note0', title: '', content: '' },
      ],
    }),
  ).toBe(false);
});
