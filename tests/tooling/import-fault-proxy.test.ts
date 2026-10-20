import { test, expect } from 'vitest';
import { createServer } from 'node:http';
import { startImportFaultProxy } from '../../scripts/device/import-fault-proxy';

test('native recovery harness drops committed responses until a restart session read', async () => {
  let commits = 0;

  const upstream = createServer((req, res) => {
    req.resume();

    req.on('end', () => {
      if (req.method === 'POST') commits++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ commits }));
    });
  });

  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));

  const address = upstream.address();
  if (!address || typeof address === 'string') throw new Error('Missing test address');

  const proxy = await startImportFaultProxy(`http://127.0.0.1:${address.port}`);

  try {
    const send = () =>
      fetch(`${proxy.origin}/api/groups/group/transactions`, { method: 'POST', body: '[]' });

    await expect(send()).rejects.toThrow();
    expect(commits).toBe(1);

    await expect(send()).rejects.toThrow();
    expect(commits).toBe(2);

    expect(proxy.evidence()).toEqual({
      droppedResponses: 2,
      resumed: false,
      failedReads: 0,
      failedStartupReads: 0,
      importWrites: 2,
    });
    expect((await fetch(`${proxy.origin}/api/me`)).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect(proxy.evidence()).toEqual({
      droppedResponses: 2,
      resumed: true,
      failedReads: 0,
      failedStartupReads: 0,
      importWrites: 3,
    });
  } finally {
    proxy.close();
    upstream.closeAllConnections();
    await new Promise<void>(resolve => upstream.close(() => resolve()));
  }
});
