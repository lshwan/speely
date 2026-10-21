import { expect, it } from 'vitest';
import { blankComments } from '../../scripts/review/source-comments';

it('blanks line and block comments and keeps every newline', () => {
  const source =
    'const kept=1; // keeps the key out of localStorage\n/* first\n   second */const after=2;';
  const blanked = blankComments(source);
  expect(blanked.split('\n')).toHaveLength(3);
  expect(blanked).not.toContain('localStorage');
  expect(blanked).not.toContain('second');
  expect(blanked).toContain('const kept=1;');
  expect(blanked).toContain('const after=2;');
});

it('leaves strings, template literals and regular expressions whole', () => {
  const source = [
    "const url='https://example.com';",
    'const path=`/api//${id}`;',
    'const slashes=/\\/\\//g;',
    'const classed=/[/*]x/;',
    'const ratio=total / count; // trailing',
  ].join('\n');
  expect(blankComments(source).split('\n')).toEqual([
    "const url='https://example.com';",
    'const path=`/api//${id}`;',
    'const slashes=/\\/\\//g;',
    'const classed=/[/*]x/;',
    `const ratio=total / count; ${' '.repeat('// trailing'.length)}`,
  ]);
});
