import { execFileSync } from 'node:child_process';
import { copyFile } from 'node:fs/promises';
import { webSourceHashes, writeWebBuildEvidence } from '../../scripts/build/web-build-evidence';

export default async function setup() {
  const before = await webSourceHashes();
  execFileSync('npm', ['run', 'build'], { stdio: 'inherit' });
  await writeWebBuildEvidence('dist', before);
  await copyFile('dist/speely-web-build.json', 'reports/compiled-file-build.json');
}
