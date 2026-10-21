import { writeFile } from 'node:fs/promises';
import { verifyWebBuildEvidence } from '../../scripts/build/web-build-evidence';

export default async function teardown() {
  const result = await verifyWebBuildEvidence('reports/compiled-file-build.json');
  await writeFile(
    'reports/compiled-file-build-verification.json',
    JSON.stringify({ createdAt: new Date().toISOString(), ...result }, null, 2) + '\n',
  );
}
