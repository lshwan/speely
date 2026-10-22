import { createServer, request } from 'node:http';
import { once } from 'node:events';

export type ApiSwitchboard = {
  origin: string;
  /** Sends the app's requests to this test's server or fixture from now on. */
  routeTo: (upstream: string) => void;
  /** Answers 503 until the next routeTo, so a stray request between tests reaches no server. */
  disconnect: () => void;
  close: () => Promise<void>;
};

/**
 * The fixed loopback origin the suite's single app build is pointed at. Each test reroutes it to its own
 * server or fault fixture, so the app is built once while every test keeps its own ledger.
 */
export async function startApiSwitchboard(port: number): Promise<ApiSwitchboard> {
  const state: { upstream: URL | undefined } = { upstream: undefined };

  const switchboard = createServer((incoming, outgoing) => {
    const upstream = state.upstream;
    if (!upstream) {
      incoming.resume();
      outgoing.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      outgoing.end(JSON.stringify({ error: 'No suite server is connected between tests' }));
      return;
    }

    const forward = request(
      new URL(incoming.url ?? '/', upstream),
      { method: incoming.method, headers: { ...incoming.headers, host: upstream.host } },
      response => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers);
        response.on('error', () => outgoing.destroy());
        response.pipe(outgoing);
      },
    );
    // A fixture that drops a response destroys the upstream socket: the app must see the same lost
    // connection, never a response the switchboard made up.
    forward.on('error', () => outgoing.destroy());
    incoming.pipe(forward);
  });

  switchboard.listen(port, '127.0.0.1');
  await once(switchboard, 'listening');
  const address = switchboard.address();
  if (!address || typeof address === 'string') throw new Error('The switchboard has no port');

  return {
    origin: `http://127.0.0.1:${address.port}`,
    routeTo: upstream => {
      state.upstream = new URL(upstream);
    },
    disconnect: () => {
      state.upstream = undefined;
    },
    close: async () => {
      switchboard.closeAllConnections();
      switchboard.close();
      await once(switchboard, 'close');
    },
  };
}
