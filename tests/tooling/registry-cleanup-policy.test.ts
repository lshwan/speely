import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const infraDirectory = resolve(__dirname, '../../infra');
const cleanupPolicyOpening = /cleanup_policies\s*\{/g;

function findBlockBodies(source: string, opening: RegExp): string[] {
  return Array.from(source.matchAll(opening), match => {
    const bodyStart = match.index + match[0].length;

    let depth = 1;
    for (let i = bodyStart; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1;
      if (source[i] === '}') depth -= 1;
      if (depth === 0) return source.slice(bodyStart, i);
    }
    throw new Error(`unclosed block after ${match[0]}`);
  });
}

const attributeLine = /^\s*(\w+)\s*=\s*(.+?)\s*$/gm;

function readAttribute(body: string, name: string): string | undefined {
  return Array.from(body.matchAll(attributeLine)).find(match => match[1] === name)?.[2];
}

it('keeps the image tagged with the release tag, however old, and that tag is production', async () => {
  const registry = await readFile(resolve(infraDirectory, 'registry.tf'), 'utf8');
  const locals = await readFile(resolve(infraDirectory, 'locals.tf'), 'utf8');

  expect(readAttribute(locals, 'release_tag')).toBe('"production"');

  const releaseKeeps = findBlockBodies(registry, cleanupPolicyOpening).filter(
    policy =>
      readAttribute(policy, 'action') === '"KEEP"' &&
      readAttribute(policy, 'tag_prefixes') === '[local.release_tag]',
  );
  expect(releaseKeeps).toHaveLength(1);

  const [releaseKeep] = releaseKeeps;
  expect(readAttribute(releaseKeep, 'tag_state')).toBe('"TAGGED"');

  for (const narrowing of [
    'older_than',
    'newer_than',
    'package_name_prefixes',
    'version_name_prefixes',
  ])
    expect(readAttribute(releaseKeep, narrowing), narrowing).toBeUndefined();
});

it('gives staging the same registry policies by overriding nothing in the repository', async () => {
  const stagingFiles = await readdir(resolve(infraDirectory, 'staging'));
  for (const file of stagingFiles) {
    const contents = await readFile(resolve(infraDirectory, 'staging', file), 'utf8');
    expect(contents, file).not.toMatch(
      /google_artifact_registry_repository|cleanup_polic|release_tag/,
    );
  }
});
