import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';

const podfileUrl = new URL('../../ios/App/Podfile', import.meta.url);
const podfileLockUrl = new URL('../../ios/App/Podfile.lock', import.meta.url);

it('keeps the committed Podfile.lock checksum in step with the Podfile, so pod install leaves the tree clean', async () => {
  const podfileSha1 = createHash('sha1')
    .update(await readFile(podfileUrl))
    .digest('hex');
  const podfileLock = await readFile(podfileLockUrl, 'utf8');

  expect(podfileLock).toMatch(/^PODFILE CHECKSUM: [0-9a-f]{40}$/m);
  expect(podfileLock).toContain(`PODFILE CHECKSUM: ${podfileSha1}\n`);
});
