// Test-only transport fault: the real API commits, then its HTTP response is lost.
import { createServer, request } from 'node:http';

export async function startImportFaultProxy(
  upstream: string,
  mode: 'response-loss' | 'refresh' = 'response-loss',
  failRestartRead = false,
) {
  let dropping = false;
  let armed = true;
  let droppedResponses = 0;
  let resumed = false;
  let failedReads = 0;
  let importWrites = 0;

  let restartArmed = failRestartRead,
    restartDropping = false,
    failedStartupReads = 0;

  const proxy = createServer((incoming, outgoing) => {
    if (
      mode === 'refresh' &&
      restartArmed &&
      importWrites > 0 &&
      incoming.method === 'GET' &&
      incoming.url === '/api/me'
    ) {
      restartArmed = false;
      restartDropping = true;
    }

    if (
      restartDropping &&
      incoming.method === 'GET' &&
      /^\/api\/groups\/[^/]+\/dashboards$/.test(incoming.url ?? '')
    ) {
      restartDropping = false;
      failedStartupReads++;
      outgoing.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      outgoing.end(JSON.stringify({ error: 'Synthetic initial ledger read failure' }));
      return;
    }

    if (
      mode === 'refresh' &&
      dropping &&
      incoming.method === 'GET' &&
      /^\/api\/groups\/[^/]+\/transactions$/.test(incoming.url ?? '')
    ) {
      dropping = false;
      failedReads++;
      outgoing.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      outgoing.end(JSON.stringify({ error: 'Synthetic read failure after committed import' }));
      return;
    }

    if (
      mode === 'response-loss' &&
      dropping &&
      incoming.method === 'GET' &&
      incoming.url === '/api/me'
    ) {
      dropping = false;
      resumed = true;
    }

    const isImport =
      incoming.method === 'POST' && /^\/api\/groups\/[^/]+\/transactions$/.test(incoming.url ?? '');

    const forward = request(
      new URL(incoming.url ?? '/', upstream),
      { method: incoming.method, headers: { ...incoming.headers, host: new URL(upstream).host } },
      response => {
        if (isImport && response.statusCode === 200) {
          importWrites++;

          if (mode === 'refresh' && armed) {
            armed = false;
            dropping = true;
          }
        }

        if (
          mode === 'response-loss' &&
          isImport &&
          (armed || dropping) &&
          response.statusCode === 200
        ) {
          armed = false;
          dropping = true;

          response.resume();

          response.on('end', () => {
            droppedResponses++;
            outgoing.destroy();
          });
        } else {
          outgoing.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(outgoing);
        }
      },
    );

    forward.on('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    });

    incoming.pipe(forward);
  });

  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));

  const address = proxy.address();
  if (!address || typeof address === 'string') throw new Error('Missing fault proxy address');

  return {
    origin: `http://127.0.0.1:${address.port}`,
    evidence: () => ({ droppedResponses, resumed, failedReads, importWrites, failedStartupReads }),
    close: () => {
      proxy.closeAllConnections();
      proxy.close();
    },
  };
}
