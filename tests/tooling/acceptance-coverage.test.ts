import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// The coverage map is the acceptance test's promise that every feature has a case: keep it in step with both sides.

const mapPath = 'tests/acceptance/coverage-map.md';
const featuresDirectory = 'docs/features';
const caseDirectories = ['tests/acceptance/web', 'tests/acceptance/phone', 'tests/acceptance/ios'];
const caseIdPattern = /\[([WPI]\d{2})\]/g;
const caseTitlePattern = /^test\(\s*['"`]\[([WPI]\d{2})\]/gm;

async function caseIdsInSpecs(): Promise<string[]> {
  const ids: string[] = [];
  for (const directory of caseDirectories)
    for (const name of await readdir(directory)) {
      const source = await readFile(join(directory, name), 'utf8');
      ids.push(...[...source.matchAll(caseTitlePattern)].map(match => match[1]));
    }
  return ids;
}

it('names every feature document in the coverage map', async () => {
  const coverageMap = await readFile(mapPath, 'utf8');
  const features = (await readdir(featuresDirectory)).filter(name => name.endsWith('.md'));
  expect(features.length).toBeGreaterThan(0);
  expect(features.filter(name => !coverageMap.includes(`\`${name}\``))).toEqual([]);
});

it('maps every acceptance case, and maps only cases that exist, each id used once', async () => {
  const coverageMap = await readFile(mapPath, 'utf8');
  const specIds = await caseIdsInSpecs();
  const mappedIds = new Set([...coverageMap.matchAll(caseIdPattern)].map(match => match[1]));
  expect(specIds.length).toBeGreaterThan(0);
  expect(new Set(specIds).size, 'a case id used by two cases').toBe(specIds.length);
  expect(specIds.filter(id => !mappedIds.has(id))).toEqual([]);
  expect([...mappedIds].filter(id => !specIds.includes(id))).toEqual([]);
});
