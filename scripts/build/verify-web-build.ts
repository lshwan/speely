import { verifyWebBuildEvidence } from './web-build-evidence';

const manifest = process.argv[2];

if (!manifest)
  throw new Error('Pass the speely-web-build.json copied from the artifact being checked.');

console.log(await verifyWebBuildEvidence(manifest));
