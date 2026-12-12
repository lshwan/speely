import { expect, it } from 'vitest';
import {
  architectureViolations,
  importReferences,
  type SourceFile,
} from '../../scripts/review/architecture-rules';

function rulesBroken(files: readonly SourceFile[]): string[] {
  return architectureViolations(files).map(
    violation => `${violation.file}:${violation.line} ${violation.rule}`,
  );
}

it('flags an import that points against the layer direction', () => {
  expect(
    rulesBroken([{ path: 'domain/ledger.ts', source: "import {Store} from '../server/store';" }]),
  ).toEqual(['domain/ledger.ts:1 architecture(layer-direction)']);
  expect(
    rulesBroken([
      {
        path: 'app/model/local-model.ts',
        source: "const model=await import('../../server/model/model');",
      },
    ]),
  ).toEqual(['app/model/local-model.ts:1 architecture(layer-direction)']);
  expect(
    rulesBroken([
      {
        path: 'app/import/read-statement-file.ts',
        source: "new Worker(new URL('../../server/worker.ts',import.meta.url))",
      },
    ]),
  ).toEqual(['app/import/read-statement-file.ts:1 architecture(layer-direction)']);
  expect(
    rulesBroken([
      { path: 'db/migrations.ts', source: "import type {Category} from '../domain/contracts';" },
    ]),
  ).toEqual(['db/migrations.ts:1 architecture(layer-direction)']);
  expect(
    rulesBroken([
      { path: 'server/auth/service.ts', source: "import {ledger} from '../../domain/ledger';" },
    ]),
  ).toEqual([]);
});

it('checks the layer of data files and of imports that share a line with other code', () => {
  expect(
    rulesBroken([
      {
        path: 'app/import/cases.ts',
        source: "import cases from '../../experiments/corpus/cases.json';",
      },
    ]),
  ).toEqual(['app/import/cases.ts:1 architecture(layer-direction)']);
  expect(
    rulesBroken([{ path: 'domain/a.ts', source: "const a=1;import {x} from '../server/y';" }]),
  ).toEqual(['domain/a.ts:1 architecture(layer-direction)']);
});

it('tells type-only imports from value imports', () => {
  const source = [
    "import type {A} from './a';",
    "import {type B, type C} from './b';",
    "import {type D, e} from './d';",
    "import {\n  f,\n  g,\n} from './f';",
    "import './style.css';",
    "// a comment about import's cost, and a path like './table-import';",
    'export type Props = {\n  label: string\n}',
    "import {apiGet} from './api';",
  ].join('\n');
  expect(importReferences(source)).toEqual([
    { specifier: './a', kind: 'type', line: 1 },
    { specifier: './b', kind: 'type', line: 2 },
    { specifier: './d', kind: 'value', line: 3 },
    { specifier: './f', kind: 'value', line: 4 },
    { specifier: './style.css', kind: 'value', line: 8 },
    { specifier: './api', kind: 'value', line: 13 },
  ]);
});

it('lets components import components, hooks and domain, and sends everything else through a hook', () => {
  const files: SourceFile[] = [
    {
      path: 'app/ledger/Panel.tsx',
      source:
        "import {Row} from './Row';\nimport {useRules} from './useRules';\nimport {ledger} from '../../domain/ledger';\nimport type {ApiClientError} from '../api';\nimport {apiGet} from '../api';\nimport {Capacitor} from '@capacitor/core';\nimport {useState} from 'react';\nimport {z} from 'zod';",
    },
    { path: 'app/ledger/Row.tsx', source: '' },
    {
      path: 'app/ledger/useRules.ts',
      source: "import {apiGet} from '../api';\nimport {Panel} from './Panel';",
    },
    { path: 'app/api.ts', source: "import {useRules} from './ledger/useRules';" },
    { path: 'domain/ledger.ts', source: '' },
  ];
  expect(rulesBroken(files)).toEqual([
    'app/ledger/Panel.tsx:5 architecture(component-imports)',
    'app/ledger/Panel.tsx:6 architecture(component-packages)',
    'app/ledger/Panel.tsx:8 architecture(component-packages)',
    'app/ledger/useRules.ts:2 architecture(hook-imports)',
    'app/api.ts:1 architecture(module-imports)',
  ]);
});

it('lets a hook file export only hooks and types, judging a default export by its own name', () => {
  const violating = [
    'export const rulesLimit = 5;',
    'export function useRules() {}',
    'export async function loadRules() {}',
    'export class RuleCache {}',
    'const ruleLabel = 1;',
    'export { ruleLabel, useRules as useRuleList, type Rule };',
    'export default function () {}',
    "export * from './rule-store';",
    'export default rulesLimit;',
  ].join('\n');
  const clean = [
    "import { useState } from 'react';",
    'const rulesLimit = 5;',
    'export type Rule = { name: string };',
    'export interface RuleSet { rules: Rule[] }',
    "export type { RuleStore } from './rule-store';",
    'export const useRuleCount = () => rulesLimit;',
    'function useRulesState() { return useState(rulesLimit); }',
    'export { useRulesState as default };',
  ].join('\n');
  expect(
    rulesBroken([
      { path: 'app/ledger/useRules.ts', source: violating },
      { path: 'app/ledger/useRuleCount.tsx', source: clean },
      { path: 'app/ledger/useRulesState.ts', source: 'export default function useRulesState() {}' },
      {
        path: 'app/ledger/useRuleTotal.ts',
        source: 'const useRuleTotal = () => 0;\nexport default useRuleTotal;',
      },
      { path: 'app/ledger/rule-store.ts', source: 'export const ruleStore = {};' },
    ]),
  ).toEqual([
    'app/ledger/useRules.ts:1 architecture(hook-exports)',
    'app/ledger/useRules.ts:3 architecture(hook-exports)',
    'app/ledger/useRules.ts:4 architecture(hook-exports)',
    'app/ledger/useRules.ts:6 architecture(hook-exports)',
    'app/ledger/useRules.ts:7 architecture(hook-exports)',
    'app/ledger/useRules.ts:8 architecture(hook-exports)',
    'app/ledger/useRules.ts:9 architecture(hook-exports)',
  ]);
});

it('keeps native platform packages behind app modules', () => {
  expect(
    rulesBroken([
      { path: 'app/native/useLinks.ts', source: "import {App} from '@capacitor/app';" },
    ]),
  ).toEqual(['app/native/useLinks.ts:1 architecture(hook-imports)']);
  expect(
    rulesBroken([{ path: 'app/native/links.ts', source: "import {App} from '@capacitor/app';" }]),
  ).toEqual([]);
});

it('keeps domain free of runtime dependencies beyond its parsers', () => {
  const files: SourceFile[] = [
    {
      path: 'domain/model.ts',
      source:
        "import type {GbnfJsonSchema} from 'node-llama-cpp';\nimport {z} from 'zod';\nimport {readFileSync} from 'node:fs';",
    },
  ];
  expect(rulesBroken(files)).toEqual(['domain/model.ts:3 architecture(domain-purity)']);
});

it('keeps routes thin, services free of HTTP, and route modules registered only by the app', () => {
  const files: SourceFile[] = [
    {
      path: 'server/ledger/routes.ts',
      source:
        "import type {Store} from '../store';\nimport {Store as RuntimeStore} from '../store';\nimport {sessionUser} from '../auth/routes';\nstore.db.prepare('SELECT 1');",
    },
    {
      path: 'server/ledger/service.ts',
      source: "import type {FastifyRequest} from 'fastify';\nconst digits=/(\\d+)/.exec(text);",
    },
    { path: 'server/auth/routes.ts', source: '' },
    { path: 'server/app.ts', source: "import {authRoutes} from './auth/routes';" },
    { path: 'server/store.ts', source: '' },
  ];
  expect(rulesBroken(files)).toEqual([
    'server/ledger/routes.ts:4 architecture(sql-in-repository)',
    'server/ledger/routes.ts:2 architecture(routes-boundary)',
    'server/ledger/routes.ts:3 architecture(routes-registered-by-app)',
    'server/ledger/service.ts:1 architecture(service-http-free)',
  ]);
});

it('names files by role', () => {
  const files: SourceFile[] = [
    { path: 'app/ledger/rulesPanel.tsx', source: '' },
    { path: 'app/ledger/RuleText.ts', source: '' },
    { path: 'app/ledger/useRules.ts', source: '' },
    { path: 'app/import/workbook.worker.ts', source: '' },
    { path: 'server/ledger/helpers.ts', source: '' },
  ];
  expect(rulesBroken(files)).toEqual([
    'app/ledger/rulesPanel.tsx:1 architecture(file-naming)',
    'app/ledger/RuleText.ts:1 architecture(file-naming)',
    'server/ledger/helpers.ts:1 architecture(file-naming)',
  ]);
});

it('ignores imports and hazards that only appear in comments, but still counts suppressions there', () => {
  const files: SourceFile[] = [
    {
      path: 'app/account/useKeys.ts',
      source: '// keeps the key out of localStorage\nconst kept=1;',
    },
    { path: 'domain/a.ts', source: "/* We export it from '../server/x' later */\nconst kept=1;" },
    { path: 'app/account/keys.ts', source: `// ${['@ts', 'ignore'].join('-')}\nconst kept=1;` },
  ];
  expect(rulesBroken(files)).toEqual(['app/account/keys.ts:1 architecture(lint-suppression)']);
});

it('closes the bypasses around fetch, RegExp, postMessage, SQL, HTML and sync calls', () => {
  const files: SourceFile[] = [
    {
      path: 'app/ledger/sync.ts',
      source: [
        "await window.fetch('/x');",
        "await globalThis.fetch('/x');",
        "const search=new RegExp('^'+query);",
        "const copied=new RegExp(rulePattern.source,'g');",
        "const flagged=new RegExp('^a','i');",
        "window.postMessage(JSON.stringify(event),'*');",
        "window.postMessage(event,{targetOrigin:'*'});",
        'element.innerHTML+=html;',
        'const equal=element.innerHTML===html;',
        "const masked=card.slice(-4).padStart(16,'*');",
        'self.postMessage(rows);',
      ].join('\n'),
    },
    {
      path: 'server/ledger/repository.ts',
      source: [
        'const sql=`DELETE FROM ${table}`;',
        'db.prepare(sql);',
        "db.prepare('SELECT * FROM rules WHERE id='+id);",
        'db.prepare(`SELECT * FROM rules WHERE id=?`);',
        'const packed=gzipSync(body);',
        'const key=scryptSync(password,salt,64);',
        'const database=new DatabaseSync(path);',
        'scheduleSync();',
      ].join('\n'),
    },
  ];
  expect(rulesBroken(files)).toEqual([
    'app/ledger/sync.ts:8 architecture(html-injection)',
    'app/ledger/sync.ts:1 architecture(fetch-outside-api)',
    'app/ledger/sync.ts:2 architecture(fetch-outside-api)',
    'app/ledger/sync.ts:3 architecture(dynamic-regexp)',
    'app/ledger/sync.ts:6 architecture(wildcard-post-message)',
    'app/ledger/sync.ts:7 architecture(wildcard-post-message)',
    'server/ledger/repository.ts:2 architecture(sql-interpolation)',
    'server/ledger/repository.ts:3 architecture(sql-interpolation)',
    'server/ledger/repository.ts:5 architecture(server-sync-io)',
    'server/ledger/repository.ts:6 architecture(server-sync-io)',
  ]);
});

it('checks SQL calls that a formatter split across lines', () => {
  const files: SourceFile[] = [
    {
      path: 'server/ledger/repository.ts',
      source: [
        'store.db.exec(',
        "  'CREATE TABLE IF NOT EXISTS rules(id TEXT PRIMARY KEY)',",
        ');',
        'store.db',
        '  .prepare(',
        "    'SELECT * FROM rules WHERE id=?',",
        '  )',
        '  .get(id);',
        'store.db',
        '  .prepare(',
        '    sql,',
        '  );',
      ].join('\n'),
    },
    { path: 'server/ledger/routes.ts', source: "store.db\n  .prepare('SELECT 1')\n  .get();" },
  ];
  expect(rulesBroken(files)).toEqual([
    'server/ledger/repository.ts:9 architecture(sql-interpolation)',
    'server/ledger/routes.ts:1 architecture(sql-in-repository)',
  ]);
});

it('prohibits patterns with a security or performance cost where they apply', () => {
  const files: SourceFile[] = [
    {
      path: 'server/ledger/repository.ts',
      source:
        "db.prepare(`DELETE FROM ${table}\n WHERE id=?`);\ndb.prepare('SELECT * FROM rules WHERE id=?');\nconst text=readFileSync(path);",
    },
    { path: 'server/index.ts', source: "mkdirSync('.data');" },
    {
      path: 'server/ledger/service.ts',
      source:
        "request.log.info({ merchant });\nlogEvent(request.log, { event: 'server.stopping' });",
    },
    { path: 'server/telemetry/server-logger.ts', source: 'logger.info(event);' },
    {
      path: 'app/ledger/SamplePanel.tsx',
      source:
        "element.innerHTML=html;\nfetch('/api/rules');\ncapture.fetch(id);\nlocalStorage.getItem('rules');\nconst token=Math.random();\nconst search=new RegExp(query);\nconst literal=new RegExp('^a');\nwindow.postMessage(event,'*');",
    },
    { path: 'app/api.ts', source: "fetch('/api/rules');" },
    { path: 'app/selected-group.ts', source: "localStorage.setItem('group',id);" },
    {
      path: 'tests/client/sample.test.ts',
      source: `// ${['oxlint', 'disable-next-line'].join('-')} no-console\nconst token=Math.random();`,
    },
  ];
  expect(rulesBroken(files)).toEqual([
    'server/ledger/repository.ts:1 architecture(sql-interpolation)',
    'server/ledger/repository.ts:4 architecture(server-sync-io)',
    'server/ledger/service.ts:1 architecture(direct-logger-call)',
    'app/ledger/SamplePanel.tsx:1 architecture(html-injection)',
    'app/ledger/SamplePanel.tsx:2 architecture(fetch-outside-api)',
    'app/ledger/SamplePanel.tsx:5 architecture(insecure-random)',
    'app/ledger/SamplePanel.tsx:6 architecture(dynamic-regexp)',
    'app/ledger/SamplePanel.tsx:8 architecture(wildcard-post-message)',
    'app/ledger/SamplePanel.tsx:4 architecture(web-storage)',
    'tests/client/sample.test.ts:1 architecture(lint-suppression)',
  ]);
});

/** Spells clock reads as placeholders so this file does not itself hold what the rule flags. */
function withClockReads(lines: readonly string[]): string {
  return lines
    .join('\n')
    .replaceAll('CLOCK_MS', ['Date', 'now()'].join('.'))
    .replaceAll('CLOCK', ['new Date', '()'].join(''))
    .replaceAll('NOW', 'now')
    .replaceAll('SEOUL_ZONE', ['timeZone:', "'Asia/Seoul'"].join(''));
}

it('takes a calendar day from the clock only through the Seoul date helpers', () => {
  const files: SourceFile[] = [
    {
      path: 'scripts/device/ios/fixture.ts',
      source: withClockReads([
        'const utcDay=CLOCK.toISOString().slice(0,10);',
        "const month=NOW.toISOString().split('T')[0];",
        "const shown=new Intl.DateTimeFormat('sv-SE',{SEOUL_ZONE}).format(day);",
        "const localDay=new Intl.DateTimeFormat('ko-KR').format(CLOCK);",
        'const dayOfMonth=CLOCK.getDate();',
        'const dayNumber=Math.floor(CLOCK_MS / 86_400_000);',
        'const today=seoulDate(CLOCK);',
        'const savedAt=CLOCK.toISOString();',
        'const nextDay=new Date(Date.parse(`${today}T00:00:00Z`)+dayMs).toISOString().slice(0,10);',
        'const startedAt=CLOCK;',
        'const deadline=new Date(startedAt.valueOf()+dayMs).toISOString();',
        "const shownTime=new Intl.DateTimeFormat('ko-KR',{SEOUL_ZONE,hour:'2-digit',minute:'2-digit'});",
        "const shownAt=new Intl.DateTimeFormat('ko-KR',{dateStyle:'short',timeStyle:'short',SEOUL_ZONE});",
        'const parsed=new Date(Date.parse(stored));',
        'const parsedDay=parsed.toISOString().slice(0,10);',
        'const clockDay=CLOCK;',
        'const later=1;',
        'const day=clockDay.toISOString().slice(0,10);',
        'const checkedAt=CLOCK;',
        'const checkedAt=new Date(stored);',
        'const checkedHour=checkedAt.getHours();',
      ]),
    },
    {
      path: 'domain/ledger.ts',
      source: withClockReads(['const day=CLOCK.toISOString().slice(0,10);']),
    },
  ];
  expect(rulesBroken(files)).toEqual([
    'scripts/device/ios/fixture.ts:1 architecture(clock-calendar-date)',
    'scripts/device/ios/fixture.ts:2 architecture(clock-calendar-date)',
    'scripts/device/ios/fixture.ts:3 architecture(clock-calendar-date)',
    'scripts/device/ios/fixture.ts:4 architecture(clock-calendar-date)',
    'scripts/device/ios/fixture.ts:5 architecture(clock-calendar-date)',
    'scripts/device/ios/fixture.ts:6 architecture(clock-calendar-date)',
    'scripts/device/ios/fixture.ts:16 architecture(clock-calendar-date)',
  ]);
});

it('flags a native test that formats today from the clock, and only the patterns for its layer', () => {
  const files: SourceFile[] = [
    {
      path: 'ios/App/SpeelyUITests/SpeelyUITests.swift',
      source: [
        'let dateFormatter = DateFormatter()',
        'dateFormatter.dateFormat = "yyyy-MM-dd"',
        'dateFormatter.timeZone = TimeZone(identifier: "Asia/Seoul")',
        'let today = dateFormatter.string(from: Date())',
        '// Calendar.current would give the simulator zone',
        'let cafeDate = try XCTUnwrap(shownManualDate(webView))',
        'let token = Math.random()',
      ].join('\n'),
    },
    {
      path: 'android/app/src/main/java/app/speely/diary/CaptureStore.java',
      source:
        'String day = LocalDate.now().toString();\nlong savedAt = System.currentTimeMillis();',
    },
  ];
  expect(rulesBroken(files)).toEqual([
    'ios/App/SpeelyUITests/SpeelyUITests.swift:2 architecture(clock-calendar-date)',
    'ios/App/SpeelyUITests/SpeelyUITests.swift:4 architecture(clock-calendar-date)',
    'android/app/src/main/java/app/speely/diary/CaptureStore.java:1 architecture(clock-calendar-date)',
  ]);
});

it('flags tooling that names an existing component file instead of importing it', () => {
  const component = { path: 'app/account/SampleForm.tsx', source: '' };
  const files: SourceFile[] = [
    component,
    { path: 'app/import/SampleDialog.tsx', source: '' },
    { path: 'app/main.tsx', source: '' },
    { path: 'app/account/sample-form.ts', source: '' },
    {
      path: 'tests/tooling/sample-form.test.ts',
      source: [
        "import { SampleForm } from '../../app/account/SampleForm.tsx';",
        "const form = await readFile('app/account/SampleForm.tsx', 'utf8');",
        'const page = \'<script type="module" src="/app/main.tsx"></script>\';',
        "const gone = await readFile('app/account/Missing.tsx', 'utf8');",
        "const module = await readFile('app/account/sample-form.ts', 'utf8');",
        '// app/account/SampleForm.tsx renders the fields',
        "const url = new URL('../../app/account/SampleForm.tsx', import.meta.url);",
        "import formSource from '../../app/account/SampleForm.tsx?raw';",
        "const lazyForm = await import('../../app/account/SampleForm.tsx');",
      ].join('\n'),
    },
    { path: 'scripts/build/sample-plugin.ts', source: `const formModule = '/${component.path}';` },
    {
      path: 'tests/e2e/sample.spec.ts',
      source: "const { SampleDialog } = await import('/app/import/SampleDialog.tsx' as string);",
    },
    { path: 'app/account/useSampleForm.ts', source: "const path = 'app/account/SampleForm.tsx';" },
  ];
  expect(rulesBroken(files)).toEqual([
    'tests/tooling/sample-form.test.ts:2 architecture(component-path)',
    'tests/tooling/sample-form.test.ts:7 architecture(component-path)',
    'tests/tooling/sample-form.test.ts:8 architecture(component-path)',
    'scripts/build/sample-plugin.ts:1 architecture(component-path)',
    'tests/e2e/sample.spec.ts:1 architecture(component-path)',
  ]);
});
