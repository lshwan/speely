import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { blankComments } from '../../scripts/review/source-comments';

const repoRoot = join(import.meta.dirname, '../..');

/** Copy people see comes from the app's screens, the domain's consent text and the server's error messages. */
const copyRoots: ReadonlyArray<string> = ['app', 'domain', 'server'];

const modelNameWord = /\bJev\b/;

/** The Android auto-read consent names the processor word for word under its consent version. */
const consentTextNamingModel: ReadonlyArray<string> = [
  '앱을 보고 있을 때 모은 알림을 순서대로 Jev로 읽습니다.',
  '전화번호·주민등록번호·카드번호·이메일을 가린 알림 원문을 Speely 서버와 외부 TypeSafe Jev',
];

async function listSourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries
    .filter(entry => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map(entry => join(entry.parentPath, entry.name));
}

function findModelNameLines(source: string): string[] {
  return blankComments(source)
    .split('\n')
    .map(line => line.trim())
    .filter(line => modelNameWord.test(line) && !consentTextNamingModel.includes(line));
}

it('keeps the internal model name out of the app, domain and server text people see', async () => {
  const offending: string[] = [];
  for (const root of copyRoots) {
    for (const file of await listSourceFiles(join(repoRoot, root))) {
      const lines = findModelNameLines(await readFile(file, 'utf8'));
      offending.push(...lines.map(line => `${file.slice(repoRoot.length + 1)}: ${line}`));
    }
  }
  expect(offending).toEqual([]);
});

it('flags copy that names the model and passes identifiers and comments', () => {
  const source = [
    "const label = 'Jev로 내역 읽기';",
    'const rows = await extractWithJev(raw); // asks Jev',
    '/** Jev reads the text. */',
    '        앱을 보고 있을 때 모은 알림을 순서대로 Jev로 읽습니다.',
  ].join('\n');
  expect(findModelNameLines(source)).toEqual(["const label = 'Jev로 내역 읽기';"]);
});
