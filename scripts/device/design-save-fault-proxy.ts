// Test-only proxy: the actual API commits a design, then its response is lost.
import { createServer, request } from 'node:http';

export async function startDesignSaveFaultProxy(upstream: string) {
  let armed = true,
    dropping = false,
    resumed = false,
    droppedResponses = 0,
    successfulWrites = 0;

  const proxy = createServer((incoming, outgoing) => {
    if (dropping && incoming.method === 'GET' && incoming.url === '/api/me') {
      dropping = false;
      resumed = true;
    }

    const isSave =
      incoming.method === 'PUT' &&
      /^\/api\/groups\/[^/]+\/dashboards\/[^/]+$/.test(incoming.url ?? '');

    const forward = request(
      new URL(incoming.url ?? '/', upstream),
      { method: incoming.method, headers: { ...incoming.headers, host: new URL(upstream).host } },
      response => {
        if (isSave && response.statusCode === 200) successfulWrites++;

        if (isSave && response.statusCode === 200 && (armed || dropping)) {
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
  if (!address || typeof address === 'string')
    throw new Error('Missing design fault proxy address');

  return {
    origin: `http://127.0.0.1:${address.port}`,
    evidence: () => ({ droppedResponses, resumed, successfulWrites }),
    close: () => {
      proxy.closeAllConnections();
      proxy.close();
    },
  };
}
