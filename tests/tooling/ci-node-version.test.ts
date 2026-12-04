import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repositoryRoot = resolve(__dirname, '../..');

async function readRepositoryFile(path: string): Promise<string> {
  return readFile(resolve(repositoryRoot, path), 'utf8');
}

describe('the Node CI tests on', () => {
  it('is the Node every stage of the production image runs', async () => {
    const workflow = await readRepositoryFile('.github/workflows/check.yml');
    const dockerfile = await readRepositoryFile('Dockerfile');

    const ciVersions = [...workflow.matchAll(/^\s*SPEELY_NODE_VERSION:\s*(\S+)\s*$/gm)].map(
      match => match[1],
    );
    const imageVersions = [...dockerfile.matchAll(/^FROM node:([^\s-]+)/gm)].map(match => match[1]);

    expect(ciVersions).toHaveLength(1);
    expect(imageVersions.length).toBeGreaterThan(0);
    expect(new Set(imageVersions)).toEqual(new Set(ciVersions));
  });
});
