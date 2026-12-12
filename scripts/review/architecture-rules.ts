import { posix } from 'node:path';
import { blankComments } from './source-comments';
import type { Violation } from './violation-baseline';

export type SourceFile = { path: string; source: string };

type ImportKind = 'value' | 'type';

type ImportReference = { specifier: string; kind: ImportKind; line: number };

type ImportTarget =
  | { type: 'source'; path: string }
  | { type: 'package'; name: string }
  | { type: 'asset'; path: string };

type FileRole =
  | 'app-component'
  | 'app-hook'
  | 'app-module'
  | 'app-entry'
  | 'server-routes'
  | 'server-service'
  | 'server-module'
  | 'domain'
  | 'db'
  | 'tooling';

/** Layers each layer must not import, in either kind; `tooling` (scripts, experiments, tests) may reach into all. */
const forbiddenLayers: Readonly<Record<string, readonly string[]>> = Object.freeze({
  domain: ['app', 'server', 'db', 'scripts', 'experiments', 'tests'],
  app: ['server', 'db', 'scripts', 'experiments', 'tests'],
  server: ['app', 'scripts', 'experiments', 'tests'],
  db: ['app', 'server', 'domain', 'scripts', 'experiments', 'tests'],
});

const domainRuntimePackages: ReadonlySet<string> = new Set(['zod', 'xlsx']);

const componentRuntimePackages: ReadonlySet<string> = new Set(['react', 'lucide-react']);

const platformPackagePrefixes = ['@capacitor/', '@cantoo/', '@wllama/'] as const;

const vagueModuleNames: ReadonlySet<string> = new Set([
  'utils',
  'util',
  'helpers',
  'helper',
  'common',
  'misc',
]);

export const typeScriptSourceExtensions = ['.ts', '.tsx', '.mts', '.js', '.mjs'] as const;

/** Swift and Java sources get only the forbidden patterns written for their layers. */
export const nativeSourceExtensions: readonly string[] = ['.swift', '.java'];

const kebabCaseFile = /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+)*\.(ts|mts|js|mjs)$/;

const pascalCaseComponentFile = /^[A-Z][A-Za-z0-9]*\.tsx$/;

const hookFile = /^use[A-Z][A-Za-z0-9]*\.tsx?$/;

const hookName = /^use[A-Z][A-Za-z0-9$]*$/;

/** A runtime declaration a module exports; `default` may follow with or without a name. */
const exportedDeclaration =
  /(?<![\w$.'"/-])export\s+(default\s+)?(?:abstract\s+)?(?:async\s+)?(function\s*\*?|class|const|let|var|enum)\s*([\w$]*)/g;

/** `export default <expression>`, other than a function or class declaration. */
const exportedDefaultExpression =
  /(?<![\w$.'"/-])export\s+default\s+(?!(?:abstract\s+)?(?:async\s+)?(?:function|class)\b)([\w$]*)/g;

/** `export {…}` with or without `from`, and `export *`. */
const exportedList =
  /(?<![\w$.'"/-])export\s+(type\s+)?(?:\{([\w\s,$]*)\}|\*(?:\s+as\s+([\w$]+))?\s*from)/g;

const sqlCall = /\b(db|database)\s*\.\s*(prepare|exec)\s*\(/g;

// The clause allows only what an import or export clause can hold, so a match cannot run on into the next statement.
// Keywords must not follow a name character or quote (`table-import'`), and specifiers hold no whitespace.
const importStatement =
  /(?<![\w$.'"/-])(import|export)\s+(type\s+)?([\w\s{},*$]*?)\s*from\s*['"]([^'"\s]+)['"]/g;

const sideEffectImport = /(?<![\w$.'"/-])import\s*['"]([^'"\s]+)['"]/g;

const dynamicImport = /(?<![\w$.'"/-])import\s*\(\s*['"]([^'"\s]+)['"]\s*\)/g;

/** An `app/…/*.tsx` path at the start of a string or after a slash, ending the string. */
const componentPathLiteral = /(?<=['"`/])app\/(?:[\w.-]+\/)*[\w.-]+\.tsx(?=['"`?#])/g;

/** The text before a component path that makes it a relative import specifier. */
const checkedImportPrefix = /(?:\bfrom|\bimport\s*\(?)\s*['"](?:\.{1,2}\/)+(?:[\w.-]+\/)*$/;

const componentPathLayers: readonly string[] = ['scripts', 'tests', 'experiments'];

const workerUrl = /\bnew\s+URL\s*\(\s*['"](\.{1,2}\/[^'"\s]+)['"]/g;

function lineAt(source: string, offset: number): number {
  return source.slice(0, offset).split('\n').length;
}

/** A clause like `{type A, type B}` imports only types even without a leading `type`. */
function isTypeOnlyClause(clause: string): boolean {
  const named = clause.match(/^\{([\s\S]*)\}$/);
  if (!named) return false;
  const names = named[1]
    .split(',')
    .map(name => name.trim())
    .filter(Boolean);
  return names.length > 0 && names.every(name => name.startsWith('type '));
}

export function importReferences(source: string): ImportReference[] {
  const references: ImportReference[] = [];
  for (const match of source.matchAll(importStatement)) {
    const [, , typeKeyword, clause, specifier] = match;
    const kind: ImportKind = typeKeyword || isTypeOnlyClause(clause.trim()) ? 'type' : 'value';
    references.push({ specifier, kind, line: lineAt(source, match.index) });
  }
  for (const pattern of [sideEffectImport, dynamicImport, workerUrl]) {
    for (const match of source.matchAll(pattern))
      references.push({ specifier: match[1], kind: 'value', line: lineAt(source, match.index) });
  }
  return references.sort((left, right) => left.line - right.line);
}

function packageName(specifier: string): string {
  const segments = specifier.split('/');
  return specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0];
}

function resolveImport(
  fromPath: string,
  specifier: string,
  knownPaths: ReadonlySet<string>,
): ImportTarget {
  if (!specifier.startsWith('.')) return { type: 'package', name: packageName(specifier) };
  const joined = posix.normalize(posix.join(posix.dirname(fromPath), specifier));
  const candidates = [
    joined,
    ...typeScriptSourceExtensions.map(extension => `${joined}${extension}`),
    `${joined}/index.ts`,
  ];
  const resolved = candidates.find(candidate => knownPaths.has(candidate));
  if (resolved) return { type: 'source', path: resolved };
  return typeScriptSourceExtensions.some(extension => joined.endsWith(extension)) ||
    !posix.extname(joined)
    ? { type: 'source', path: joined }
    : { type: 'asset', path: joined };
}

function layerOf(path: string): string {
  return path.split('/')[0];
}

function roleOf(path: string): FileRole {
  const name = posix.basename(path);
  switch (layerOf(path)) {
    case 'app':
      if (name === 'main.tsx') return 'app-entry';
      if (hookFile.test(name)) return 'app-hook';
      if (name.endsWith('.tsx')) return 'app-component';
      return 'app-module';
    case 'server':
      if (name === 'routes.ts') return 'server-routes';
      if (name === 'service.ts') return 'server-service';
      return 'server-module';
    case 'domain':
      return 'domain';
    case 'db':
      return 'db';
    default:
      return 'tooling';
  }
}

function isPlatformPackage(name: string): boolean {
  return platformPackagePrefixes.some(prefix => name.startsWith(prefix));
}

type ImportContext = {
  file: SourceFile;
  role: FileRole;
  reference: ImportReference;
  target: ImportTarget;
};

type ImportRule = (context: ImportContext) => string | undefined;

const layerDirection: ImportRule = ({ file, target }) => {
  if (target.type === 'package') return undefined;
  const targetLayer = layerOf(target.path);
  return forbiddenLayers[layerOf(file.path)]?.includes(targetLayer)
    ? `imports ${target.path} from the ${targetLayer} layer`
    : undefined;
};

const domainPurity: ImportRule = ({ role, reference, target }) => {
  if (role !== 'domain' || reference.kind === 'type' || target.type !== 'package') return undefined;
  return domainRuntimePackages.has(target.name)
    ? undefined
    : `domain stays pure; it may not load ${target.name} at runtime`;
};

/** Components render and hold UI state; storage, network, native bridges and model clients are reached through hooks. */
const componentImports: ImportRule = ({ role, reference, target }) => {
  if (role !== 'app-component' || reference.kind === 'type' || target.type !== 'source')
    return undefined;
  const targetRole = roleOf(target.path);
  if (targetRole === 'app-component' || targetRole === 'app-hook' || targetRole === 'domain')
    return undefined;
  return `a component may import components, hooks and domain; move the use of ${target.path} into a hook`;
};

const componentPackages: ImportRule = ({ role, reference, target }) => {
  if (role !== 'app-component' || reference.kind === 'type' || target.type !== 'package')
    return undefined;
  if (componentRuntimePackages.has(target.name)) return undefined;
  return `a component may not load ${target.name}; wrap it in an app module and reach it through a hook`;
};

const hookImports: ImportRule = ({ role, reference, target }) => {
  if (role !== 'app-hook' || reference.kind === 'type') return undefined;
  if (target.type === 'package' && isPlatformPackage(target.name))
    return `a hook may not load ${target.name}; wrap it in an app module`;
  if (target.type === 'source' && roleOf(target.path) === 'app-component')
    return `a hook may not import the component ${target.path}`;
  return undefined;
};

const moduleImports: ImportRule = ({ role, reference, target }) => {
  if (role !== 'app-module' || reference.kind === 'type' || target.type !== 'source')
    return undefined;
  const targetRole = roleOf(target.path);
  return targetRole === 'app-component' || targetRole === 'app-hook'
    ? `an app module may not import the ${targetRole === 'app-hook' ? 'hook' : 'component'} ${target.path}`
    : undefined;
};

const routesBoundary: ImportRule = ({ role, reference, target }) => {
  if (role !== 'server-routes' || reference.kind === 'type') return undefined;
  if (target.type === 'source' && target.path === 'server/store.ts')
    return 'routes take the Store as a type; data access goes through the service';
  if (target.type === 'package' && target.name === 'node:sqlite')
    return 'routes may not open the database';
  return undefined;
};

const serviceHttpFree: ImportRule = ({ role, target }) => {
  if (role !== 'server-service' || target.type !== 'package') return undefined;
  return target.name === 'fastify' || target.name.startsWith('@fastify/')
    ? `a service stays free of HTTP; ${target.name} belongs in routes.ts`
    : undefined;
};

const routesRegisteredByApp: ImportRule = ({ file, target }) => {
  if (
    target.type !== 'source' ||
    roleOf(target.path) !== 'server-routes' ||
    file.path === 'server/app.ts' ||
    layerOf(file.path) !== 'server'
  )
    return undefined;
  return `only server/app.ts imports routes; share ${target.path}'s logic through its service or a module`;
};

const importRules: Readonly<Record<string, ImportRule>> = Object.freeze({
  'layer-direction': layerDirection,
  'domain-purity': domainPurity,
  'component-imports': componentImports,
  'component-packages': componentPackages,
  'hook-imports': hookImports,
  'module-imports': moduleImports,
  'routes-boundary': routesBoundary,
  'service-http-free': serviceHttpFree,
  'routes-registered-by-app': routesRegisteredByApp,
});

function fileNamingViolation(path: string): string | undefined {
  const name = posix.basename(path);
  const stem = name.split('.')[0];
  if (vagueModuleNames.has(stem)) return `name the module for what it holds, not ${stem}`;
  if (layerOf(path) === 'app') {
    if (
      name.endsWith('.tsx') &&
      name !== 'main.tsx' &&
      !pascalCaseComponentFile.test(name) &&
      !hookFile.test(name)
    )
      return 'a component file is PascalCase';
    if (!name.endsWith('.tsx') && !kebabCaseFile.test(name) && !hookFile.test(name))
      return 'a module file is kebab-case; a hook file is useName';
    return undefined;
  }
  return name.endsWith('.tsx') || kebabCaseFile.test(name)
    ? undefined
    : 'a module file is kebab-case';
}

type ForbiddenPattern = {
  rule: string;
  pattern: RegExp;
  layers: readonly string[];
  allowedFiles?: ReadonlySet<string>;
  /** Comments are searched too, for directives that live in comments. */
  searchesComments?: boolean;
  message: string;
};

/** A clock read: the current instant as a Date. */
const clockRead = /\bnew\s+Date\(\s*(?:Date\.now\(\s*\)\s*)?\)/.source;

/** A Date method that cuts an instant into a calendar day: a UTC slice, a local date string or a local getter. */
const calendarCut =
  /\s*\.\s*(?:to(?:ISOString|JSON)\(\s*\)\s*\.\s*(?:slice|substring|substr|split)\b|to(?:LocaleDateString|DateString)\b|[gs]et(?:UTC)?(?:FullYear|Month|Date|Day|Hours)\b)/
    .source;

/** Patterns with a security or performance cost; matched on whole source so they also catch multi-line forms. */
const forbiddenPatterns: readonly ForbiddenPattern[] = Object.freeze([
  {
    rule: 'sql-interpolation',
    pattern:
      /\b(db|database)\s*\.\s*(prepare|exec)\s*\(\s*(`[^`]*\$\{|(['"])(?:(?!\4)[^\\\n]|\\.)*\4\s*\+|(?![\s`'"]))/g,
    layers: ['server', 'db'],
    message:
      'write the SQL as a literal in the call and bind values with ?; never interpolate, concatenate or pass it in a variable',
  },
  {
    rule: 'lint-suppression',
    pattern: /\b(eslint|oxlint)-disable|@ts-(ignore|expect-error|nocheck)\b/g,
    layers: ['app', 'server', 'domain', 'db', 'scripts', 'tests', 'experiments'],
    searchesComments: true,
    message: 'fix the finding instead of silencing it; a silenced finding escapes the checks',
  },
  {
    rule: 'html-injection',
    pattern:
      /\.(innerHTML|outerHTML)\s*\+?=(?!=)|\binsertAdjacentHTML\s*\(|\bdocument\.write(ln)?\s*\(/g,
    layers: ['app', 'server', 'domain'],
    message: 'render text through React; never write HTML strings into the DOM',
  },
  {
    rule: 'fetch-outside-api',
    pattern: /(?<![.\w$])fetch\s*\(|\b(window|globalThis|self)\.fetch\s*\(/g,
    layers: ['app'],
    allowedFiles: new Set(['app/api.ts']),
    message: 'network calls go through app/api.ts, which carries the CSRF token and error handling',
  },
  {
    rule: 'insecure-random',
    pattern: /\bMath\.random\s*\(/g,
    layers: ['app', 'server', 'domain'],
    message: 'use crypto.getRandomValues or crypto.randomUUID; Math.random is guessable',
  },
  {
    rule: 'dynamic-regexp',
    // Allowed: one complete string literal, or the .source of an existing regular expression.
    pattern:
      /\b(new\s+)?RegExp\s*\(\s*(?!(['"])(?:(?!\2)[^\\\n]|\\.)*\2\s*[,)]|[\w$.]+\.source\s*[,)])/g,
    layers: ['app', 'server', 'domain'],
    message: 'build regular expressions from literals; a pattern from data can hang the thread',
  },
  {
    rule: 'wildcard-post-message',
    pattern:
      /\bpostMessage\s*\((?:[^()]|\([^()]*\))*?,\s*['"]\*['"]\s*[,)]|\btargetOrigin\s*:\s*['"]\*['"]/g,
    layers: ['app'],
    message: 'name the target origin; * hands the message to any page',
  },
  {
    rule: 'web-storage',
    pattern: /\b(localStorage|sessionStorage)\b/g,
    layers: ['app'],
    allowedFiles: new Set([
      'app/selected-group.ts',
      'app/account/device-erasure-keys.ts',
      'app/account/deletion-attempts.ts',
      'app/account/erasure-marker.ts',
    ]),
    message:
      'web storage is plaintext on the device; only the named storage modules may touch it, and never with ledger data',
  },
  {
    rule: 'direct-logger-call',
    pattern: /\b(log|logger)\s*\.\s*(trace|debug|info|warn|error|fatal)\s*\(/g,
    layers: ['server'],
    allowedFiles: new Set(['server/telemetry/server-logger.ts']),
    message:
      'log through logEvent, logRequest, logRefusal or logError with an allow-listed record from server/telemetry/log-records.ts',
  },
  {
    rule: 'clock-calendar-date',
    pattern: new RegExp(
      [
        `(?:${clockRead}|\\bnow)${calendarCut}`,
        // A name other than `now` (flagged where it is cut) bound straight to a clock read and cut into a day further on.
        `\\b(?:const|let|var)\\s+(?!now\\b)([\\w$]+)\\s*(?::\\s*Date\\s*)?=\\s*${clockRead}\\s*;(?=(?:(?!\\b(?:const|let|var)\\s+\\1\\b)[^])*?\\b\\1${calendarCut})`,
        /\.\s*format(?:ToParts)?\(\s*(?:new\s+Date\(\s*\)|Date\.now\(\s*\))\s*\)/.source,
        // A date-only Seoul formatter; one that names a time of day shows a stored instant's Seoul time.
        /\{(?![^{}]*\b(?:hour|minute|second|timeStyle)\s*:)[^{}]*\btimeZone\s*:\s*['"]Asia\/Seoul['"]/
          .source,
        /\bDate\.now\(\s*\)\s*[/%]\s*(?:86_?400_?000|864e5)\b/.source,
      ].join('|'),
      'g',
    ),
    layers: ['app', 'server', 'domain', 'scripts', 'tests', 'experiments'],
    allowedFiles: new Set(['domain/ledger.ts']),
    message:
      "take the calendar day from seoulDate (domain/ledger.ts) on one instant the flow holds, and compute weeks and months with bounds; UTC, device-local and a second clock read each give another day around midnight. To show a stored instant's Seoul time of day, name hour, minute or timeStyle in the same Intl options literal",
  },
  {
    rule: 'clock-calendar-date',
    pattern:
      /\bdateFormat\s*=\s*"[^"\n]*yyyy|\.string\(\s*from:\s*Date\(\s*\)\s*\)|\bCalendar\.current\b|\bLocalDate(?:Time)?\.now\s*\(|\bnew\s+SimpleDateFormat\s*\(\s*"[^"\n]*yyyy|\bCalendar\.getInstance\s*\(/g,
    layers: ['ios', 'android'],
    message:
      "never compute a calendar day from the device clock in native code. Production Android code records the instant (System.currentTimeMillis()) and iOS code reads no clock; the web layer takes the day with seoulDate; a UI test expects the date the app showed or saved (read the form's 날짜), since its clock read and the app's straddle midnight",
  },
  {
    rule: 'server-sync-io',
    pattern:
      /\b(readFileSync|writeFileSync|appendFileSync|existsSync|readdirSync|statSync|lstatSync|mkdirSync|rmSync|unlinkSync|renameSync|copyFileSync|openSync|execSync|execFileSync|spawnSync|gzipSync|gunzipSync|deflateSync|inflateSync|brotliCompressSync|brotliDecompressSync|scryptSync|pbkdf2Sync|generateKeyPairSync|randomFillSync)\s*\(/g,
    layers: ['server'],
    allowedFiles: new Set(['server/index.ts']),
    message:
      'synchronous file, process, compression or crypto calls block every request; use the async API',
  },
]);

function forbiddenPatternViolations(file: SourceFile, code: string): Violation[] {
  return forbiddenPatterns.flatMap(forbidden => {
    if (!forbidden.layers.includes(layerOf(file.path)) || forbidden.allowedFiles?.has(file.path))
      return [];
    const searched = forbidden.searchesComments ? file.source : code;
    return [...searched.matchAll(forbidden.pattern)].map(match => ({
      file: file.path,
      rule: `architecture(${forbidden.rule})`,
      line: lineAt(file.source, match.index),
      message: forbidden.message,
    }));
  });
}

type ExportedValue = { name: string; offset: number };

/**
 * The runtime values a module exports, each by the name it is judged under: a default export by
 * its declared or local name, `*` for an anonymous default or a whole module passed through.
 */
function exportedValues(code: string): ExportedValue[] {
  const declared = [...code.matchAll(exportedDeclaration)].map(match => ({
    name: match[3] || (match[1] ? '*' : ''),
    offset: match.index,
  }));
  const defaultExpressions = [...code.matchAll(exportedDefaultExpression)].map(match => ({
    name: match[1] || '*',
    offset: match.index,
  }));
  const listed = [...code.matchAll(exportedList)].flatMap(match => {
    const [, typeKeyword, names, namespace] = match;
    if (typeKeyword) return [];
    if (names === undefined) return [{ name: namespace ?? '*', offset: match.index }];
    return names
      .split(',')
      .map(name => name.trim())
      .filter(name => name && !name.startsWith('type '))
      .map(name => {
        const [local, exported = local] = name.split(/\s+as\s+/);
        return { name: exported === 'default' ? local : exported, offset: match.index };
      });
  });
  return [...declared, ...defaultExpressions, ...listed].sort(
    (left, right) => left.offset - right.offset,
  );
}

/** A hook file exports hooks; anything else there reaches components past component-imports. */
function hookExportViolations(file: SourceFile, code: string): Violation[] {
  return exportedValues(code)
    .filter(exported => !hookName.test(exported.name))
    .map(exported => ({
      file: file.path,
      rule: 'architecture(hook-exports)',
      line: lineAt(file.source, exported.offset),
      message: `a hook file exports only hooks and types; keep ${exported.name === '*' ? 'this value' : exported.name} private to the file or move it to an app module named for what it holds`,
    }));
}

function sourceViolations(file: SourceFile, role: FileRole, code: string): Violation[] {
  const violations: Violation[] = forbiddenPatternViolations(file, code);
  if (role === 'app-hook') violations.push(...hookExportViolations(file, code));
  if (role === 'server-routes' || role === 'server-service') {
    for (const match of code.matchAll(sqlCall)) {
      violations.push({
        file: file.path,
        rule: 'architecture(sql-in-repository)',
        line: lineAt(file.source, match.index),
        message: 'SQL belongs in the feature repository',
      });
    }
  }
  return violations;
}

/**
 * Paths of existing components spelled out in tooling. A relative static or dynamic import is compiler-checked
 * and exempt; a `new URL`, `?raw` or absolute specifier is not. Paths built from parts are not seen.
 */
function componentPathViolations(
  file: SourceFile,
  code: string,
  knownPaths: ReadonlySet<string>,
): Violation[] {
  if (!componentPathLayers.includes(layerOf(file.path))) return [];
  return [...code.matchAll(componentPathLiteral)].flatMap(match => {
    const path = match[0];
    const lineStart = code.lastIndexOf('\n', match.index) + 1;
    const endsSpecifier = /['"]/.test(code.charAt(match.index + path.length));
    const isImported =
      endsSpecifier && checkedImportPrefix.test(code.slice(lineStart, match.index));
    if (!knownPaths.has(path) || roleOf(path) === 'app-entry' || isImported) return [];
    return [
      {
        file: file.path,
        rule: 'architecture(component-path)',
        line: lineAt(file.source, match.index),
        message:
          "never name a component's file: components move between feature folders. Find the module by what it renders (scan app/ for its markup in a test, match its source in a Vite transform) or import it",
      },
    ];
  });
}

function isNativeSource(path: string): boolean {
  return nativeSourceExtensions.includes(posix.extname(path));
}

export function architectureViolations(files: readonly SourceFile[]): Violation[] {
  const knownPaths: ReadonlySet<string> = new Set(files.map(file => file.path));
  return files.flatMap(file => {
    if (isNativeSource(file.path))
      return forbiddenPatternViolations(file, blankComments(file.source));
    const role = roleOf(file.path);
    const code = blankComments(file.source);
    const violations = [
      ...sourceViolations(file, role, code),
      ...componentPathViolations(file, code, knownPaths),
    ];
    const naming = fileNamingViolation(file.path);
    if (naming)
      violations.push({
        file: file.path,
        rule: 'architecture(file-naming)',
        line: 1,
        message: naming,
      });
    for (const reference of importReferences(code)) {
      const context: ImportContext = {
        file,
        role,
        reference,
        target: resolveImport(file.path, reference.specifier, knownPaths),
      };
      for (const [ruleName, rule] of Object.entries(importRules)) {
        const message = rule(context);
        if (message)
          violations.push({
            file: file.path,
            rule: `architecture(${ruleName})`,
            line: reference.line,
            message,
          });
      }
    }
    return violations;
  });
}
