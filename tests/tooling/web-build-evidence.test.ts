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
    await writeWebBuildEvidence('out', before, { root });

    expect((await verifyWebBuildEvidence('out/speely-web-build.json', root)).matched).toBe(true);
    const recorded = JSON.parse(await readFile(join(root, 'out/speely-web-build.json'), 'utf8'));
    expect((await verifyRecordedWebBuildEvidence(recorded, root)).matched).toBe(true);
    await expect(verifyRecordedWebBuildEvidence(undefined, root)).rejects.toThrow('Missing');
    await writeFile(join(root, 'app/app.ts'), 'changed');
    await expect(verifyWebBuildEvidence('out/speely-web-build.json', root)).rejects.toThrow(
      'app/app.ts',
    );
    await expect(verifyRecordedWebBuildEvidence(recorded, root)).rejects.toThrow('app/app.ts');
    await expect(writeWebBuildEvidence('out', before, { root })).rejects.toThrow('during build');

    await writeFile(join(root, 'app/app.ts'), 'original');
    await writeFile(join(root, 'app/new.ts'), 'new');

    await expect(verifyWebBuildEvidence('out/speely-web-build.json', root)).rejects.toThrow(
      'app/new.ts',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('records the auth-field variant and accepts a bare build only where one is expected', async () => {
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
    const manifest = join(root, 'out/speely-web-build.json');

    await writeWebBuildEvidence('out', await webSourceHashes(root), { root, authFields: 'bare' });
    const bare = JSON.parse(await readFile(manifest, 'utf8'));
    expect(bare.authFields).toBe('bare');
    await expect(verifyRecordedWebBuildEvidence(bare, root)).rejects.toThrow(
      'Web build has bare auth fields, not the product ones this check expects',
    );
    expect((await verifyRecordedWebBuildEvidence(bare, root, 'bare')).matched).toBe(true);

    await writeWebBuildEvidence('out', await webSourceHashes(root), { root });
    const product = JSON.parse(await readFile(manifest, 'utf8'));
    expect(product.authFields).toBe('product');
    await expect(verifyRecordedWebBuildEvidence(product, root, 'bare')).rejects.toThrow(
      'Web build has product auth fields, not the bare ones',
    );

    const older = Object.fromEntries(
      Object.entries(product).filter(([key]) => key !== 'authFields'),
    );
    expect((await verifyRecordedWebBuildEvidence(older, root)).matched).toBe(true);
    await expect(
      verifyRecordedWebBuildEvidence({ ...product, authFields: 'none' }, root),
    ).rejects.toThrow('unknown authFields');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
