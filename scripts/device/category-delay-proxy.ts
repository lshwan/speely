// Test-only: delay the first real category response so native cancellation is repeatable.
import { createServer, request } from 'node:http';

export async function startCategoryDelayProxy(upstream: string) {
  let requests = 0,
    successfulResponses = 0,
    delayedResponses = 0;

  const timers = new Set<ReturnType<typeof setTimeout>>();

  const proxy = createServer((incoming, outgoing) => {
    const category = incoming.method === 'POST' && incoming.url === '/api/categories/suggest';

    const delay = category && ++requests === 1,
      started = Date.now();

    const forward = request(
      new URL(incoming.url ?? '/', upstream),
      { method: incoming.method, headers: { ...incoming.headers, host: new URL(upstream).host } },
      response => {
        if (category && response.statusCode === 200) successfulResponses++;

        const send = () => {
          if (outgoing.destroyed) {
            response.destroy();
            return;
          }

          outgoing.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(outgoing);
        };

        if (delay) {
          const timer = setTimeout(
            () => {
              timers.delete(timer);
              delayedResponses++;
              send();
            },
            Math.max(0, 20000 - (Date.now() - started)),
          );

          timers.add(timer);
        } else send();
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
  if (!address || typeof address === 'string') throw new Error('Missing category proxy address');

  return {
    origin: `http://127.0.0.1:${address.port}`,
    evidence: () => ({
      requests,
      successfulResponses,
      delayedResponses,
      firstResponseMinimumMs: 20000,
    }),
    close: () => {
      for (const timer of timers) clearTimeout(timer);
      proxy.closeAllConnections();
      proxy.close();
    },
  };
}
