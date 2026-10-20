import { mkdir, writeFile } from 'node:fs/promises';
import { extractionSections } from '../../../domain/extraction/extraction-batch';

const inputs = [
  '',
  ' ',
  'a'.repeat(601),
  'a'.repeat(12001),
  'a\n\n'.repeat(41),
  '\u00a0\n\na',
  '\ufeff\n\na',
  'a\n\n\u3000',
  'a\r\n\r\nb',
  'a\n \t\nb',
];

for (const length of [1, 20, 298, 299, 300, 598, 599, 600])
  for (const separator of ['\n', '\n\n', '\r\n\r\n'])
    inputs.push('a'.repeat(length) + separator + 'b'.repeat(length));

for (const count of [1, 2, 3, 40])
  inputs.push(
    Array.from({ length: count }, (_, i) => `삼성카드 승인 ${i + 1},000원 합성카페`).join('\n\n'),
  );

const fixtures = inputs.map(raw => {
  try {
    return { raw, sections: extractionSections(raw) };
  } catch {
    return { raw, error: true };
  }
});

await mkdir('.cache', { recursive: true });

await writeFile('.cache/capture-section-fixtures.json', JSON.stringify(fixtures));

process.stdout.write(`${fixtures.length} synthetic source-framing cases\n`);
