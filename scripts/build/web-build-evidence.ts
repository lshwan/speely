import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';

export async function webSourceHashes(root = process.cwd()) {
  const walk = async (path: string): Promise<string[]> => {
    const entries = await readdir(resolve(root, path), { withFileTypes: true });
    const files: string[] = [];

    for (const entry of entries) {
      const name = `${path}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error(`Symlink cannot be fingerprinted: ${name}`);

      if (entry.isDirectory()) files.push(...(await walk(name)));
      else if (entry.isFile()) files.push(name);
    }

    return files;
  };

  const files = [
    ...(await walk('app')),
    ...(await walk('domain')),
    'package.json',
    'package-lock.json',
    'index.html',
    'vite.config.ts',
    'scripts/build/offline-shell-plugin.ts',
    'scripts/build/suite-auth-fields-plugin.ts',
    'tsconfig.json',
  ];
  return Object.fromEntries(
    await Promise.all(
      files.sort().map(async file => [
        file,
        createHash('sha256')
          .update(await readFile(resolve(root, file)))
          .digest('hex'),
      ]),
    ),
  );
}

export async function writeWebBuildEvidence(
  outDir: string,
  before: Record<string, string>,
  root = process.cwd(),
) {
  const after = await webSourceHashes(root);

  if (JSON.stringify(before) !== JSON.stringify(after))
    throw new Error('Web sources changed during build; rebuild before validating.');

  await writeFile(
    resolve(root, outDir, 'speely-web-build.json'),
    JSON.stringify(
      {
        version: 1,
        createdAt: new Date().toISOString(),
        scope: 'web source only; not native binary, runtime, security or beta qualification',
        sourceSha256: after,
      },
      null,
      2,
    ) + '\n',
  );
}

export async function verifyWebBuildEvidence(manifest: string, root = process.cwd()) {
  const parsed = JSON.parse(await readFile(resolve(root, manifest), 'utf8'));
  const result = await verifyRecordedWebBuildEvidence(parsed, root);
  return { manifest: relative(root, resolve(root, manifest)), ...result };
}

export async function verifyRecordedWebBuildEvidence(parsed: any, root = process.cwd()) {
  if (!parsed || typeof parsed !== 'object') throw new Error('Missing recorded web build evidence');

  if (parsed.version !== 1 || !parsed.sourceSha256 || typeof parsed.sourceSha256 !== 'object')
    throw new Error('Invalid web build evidence');

  const current = await webSourceHashes(root),
    recorded = parsed.sourceSha256;

  const changed = [...new Set([...Object.keys(current), ...Object.keys(recorded)])].filter(
    file => current[file] !== recorded[file],
  );
  if (changed.length)
    throw new Error(`Web build differs from current source: ${changed.join(', ')}`);
  return { files: Object.keys(current).length, matched: true };
}
