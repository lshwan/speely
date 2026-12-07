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

/** A total, a receipt, a note, a bar chart and a gauge at indexes 0 to 4. */
const fiveWidgets = [
  { kind: 'total' },
  { kind: 'receipt' },
  { kind: 'note' },
  { kind: 'bars' },
  { kind: 'gauge' },
] as const;

it('accepts every kind of design action for this household', async () => {
  const test = await accepts(designPlanGrammar(context, fiveWidgets));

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
  const test = await accepts(designPlanGrammar(context, fiveWidgets));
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
  const test = await accepts(designPlanGrammar(context, fiveWidgets));
  expect(test({ actions: [action] })).toBe(false);
});

it('accepts a measure on a total or chart and receipt fields on a receipt', async () => {
  const test = await accepts(designPlanGrammar(context, fiveWidgets));

  expect(
    test({
      actions: [
        { op: 'setWidgetMeasure', index: 0, value: 'count', widget: null },
        { op: 'setWidgetMeasure', index: 3, value: 'sum', widget: null },
        { op: 'setWidgetRowLimit', index: 1, value: 15, widget: null },
        { op: 'setWidgetTotalScope', index: 1, value: 'listed', widget: null },
      ],
    }),
  ).toBe(true);
});

it('lets a new widget carry its measure and receipt fields, in range only', async () => {
  const test = await accepts(designPlanGrammar(context, fiveWidgets));
  const { query: _query, ...appearance } = widget;
  const append = (fields: Record<string, unknown>) => ({
    actions: [
      {
        op: 'appendWidget',
        index: null,
        value: null,
        widget: { ...appearance, kind: 'receipt', budget: null, ...fields, query },
      },
    ],
  });

  expect(test(append({ rowLimit: 5, totalScope: 'listed' }))).toBe(true);
  expect(test(append({ measure: 'count' }))).toBe(true);
  expect(test(append({ rowLimit: 0 }))).toBe(false);
  expect(test(append({ rowLimit: 21 }))).toBe(false);
  expect(test(append({ totalScope: 'month' }))).toBe(false);
});

it.each([
  {
    case: 'a row limit on a widget that is not a receipt',
    op: 'setWidgetRowLimit',
    index: 0,
    value: 5,
  },
  { case: 'a receipt total on a note', op: 'setWidgetTotalScope', index: 2, value: 'listed' },
  { case: 'a measure on a receipt', op: 'setWidgetMeasure', index: 1, value: 'count' },
  { case: 'a row limit of 0', op: 'setWidgetRowLimit', index: 1, value: 0 },
  { case: 'a row limit above 20', op: 'setWidgetRowLimit', index: 1, value: 21 },
  { case: 'a fractional row limit', op: 'setWidgetRowLimit', index: 1, value: 2.5 },
  { case: 'an unknown measure', op: 'setWidgetMeasure', index: 0, value: 'average' },
  { case: 'an unknown receipt total', op: 'setWidgetTotalScope', index: 1, value: 'month' },
])('refuses $case', async ({ op, index, value }) => {
  const test = await accepts(designPlanGrammar(context, fiveWidgets));
  expect(test({ actions: [{ op, index, value, widget: null }] })).toBe(false);
});

it('offers no receipt operation to a document without a receipt', async () => {
  const test = await accepts(designPlanGrammar(context, [{ kind: 'total' }]));
  expect(
    test({ actions: [{ op: 'setWidgetMeasure', index: 0, value: 'count', widget: null }] }),
  ).toBe(true);
  expect(test({ actions: [{ op: 'setWidgetRowLimit', index: 0, value: 5, widget: null }] })).toBe(
    false,
  );
});

it('refuses an empty plan, more than 12 actions and trailing text', async () => {
  const test = await accepts(designPlanGrammar(context, fiveWidgets));
  const theme = { op: 'setTheme', index: null, value: 'sage', widget: null };

  expect(test({ actions: [] })).toBe(false);
  expect(test({ actions: Array.from({ length: 12 }, () => theme) })).toBe(true);
  expect(test({ actions: Array.from({ length: 13 }, () => theme) })).toBe(false);
  expect(test(JSON.stringify({ actions: [theme] }) + '\n')).toBe(false);
});

it('omits group-category aliases for a household without shared categories', async () => {
  const test = await accepts(
    designPlanGrammar({ ...context, categories: new Map() }, fiveWidgets.slice(0, 1)),
  );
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
