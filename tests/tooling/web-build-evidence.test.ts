import { it, expect } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  webSourceHashes,
  writeWebBuildEvidence,
  verifyWebBuildEvidence,
  verifyRecordedWebBuildEvidence,
} from '../../scripts/build/web-build-evidence';

it('artifact source evidence detects edits, added files and changes during build', async () => {
  const root = await mkdtemp(join(tmpdir(), 'speely-build-'));

  try {
    for (const dir of ['app', 'domain', 'scripts', 'scripts/build', 'out'])
      await mkdir(join(root, dir));

    for (const file of [
      'app/app.ts',
      'domain/types.ts',
      'package.json',
      'package-lock.json',
      'index.html',
      'vite.config.ts',
      'scripts/build/offline-shell-plugin.ts',
      'scripts/build/suite-auth-fields-plugin.ts',
      'tsconfig.json',
    ])
      await writeFile(join(root, file), 'original');

    const before = await webSourceHashes(root);
    await writeWebBuildEvidence('out', before, root);

    expect((await verifyWebBuildEvidence('out/speely-web-build.json', root)).matched).toBe(true);
    const recorded = JSON.parse(await readFile(join(root, 'out/speely-web-build.json'), 'utf8'));
    expect((await verifyRecordedWebBuildEvidence(recorded, root)).matched).toBe(true);
    await expect(verifyRecordedWebBuildEvidence(undefined, root)).rejects.toThrow('Missing');
    await writeFile(join(root, 'app/app.ts'), 'changed');
    await expect(verifyWebBuildEvidence('out/speely-web-build.json', root)).rejects.toThrow(
      'app/app.ts',
    );
    await expect(verifyRecordedWebBuildEvidence(recorded, root)).rejects.toThrow('app/app.ts');
    await expect(writeWebBuildEvidence('out', before, root)).rejects.toThrow('during build');

    await writeFile(join(root, 'app/app.ts'), 'original');
    await writeFile(join(root, 'app/new.ts'), 'new');

    await expect(verifyWebBuildEvidence('out/speely-web-build.json', root)).rejects.toThrow(
      'app/new.ts',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
