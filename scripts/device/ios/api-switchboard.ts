import { createServer, request, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import {
  presentsSeed,
  withSeededCookie,
  withSeededSetCookie,
  type SessionSeed,
} from './seeded-session';

/** How far a seeded session got: requests it was added to, and whether the app sent it back itself. */
export type SeedDelivery = { injectedRequests: number; delivered: boolean };

export type ApiSwitchboard = {
  origin: string;
  /**
   * Sends the app's requests to this test's server or fixture from now on. With a seed, the app's requests
   * carry that session and their responses set it, until the app presents it from its own cookie store.
   */
  routeTo: (upstream: string, seed?: SessionSeed) => void;
  /** The current test's seeded session, if it has one. */
  seedDelivery: () => SeedDelivery | undefined;
  /** Answers 503 until the next routeTo, so a stray request between tests reaches no server. */
  disconnect: () => void;
  close: () => Promise<void>;
};

/**
 * Keeps only the path and query of the app's request target, so a `//host/…` or absolute-form target
 * can never send it anywhere but this test's upstream.
 */
function upstreamTarget(upstream: URL, requestTarget: string): URL | undefined {
  if (!URL.canParse(requestTarget, upstream)) return undefined;
  const requested = new URL(requestTarget, upstream);
  const target = new URL(upstream.origin);
  target.pathname = requested.pathname;
  target.search = requested.search;
  return target;
}

/**
 * The fixed loopback origin the suite's single app build is pointed at. Each test reroutes it to its own
 * server or fault fixture, so the app is built once while every test keeps its own ledger.
 */
export async function startApiSwitchboard(port: number): Promise<ApiSwitchboard> {
  const state: {
    upstream: URL | undefined;
    seeding: { seed: SessionSeed; delivery: SeedDelivery } | undefined;
  } = { upstream: undefined, seeding: undefined };

  /** The seed this request carries: only until the app presents it, and never on a CORS preflight. */
  const injectsSeed = (incoming: IncomingMessage): SessionSeed | undefined => {
    const { seeding } = state;
    if (!seeding || seeding.delivery.delivered || incoming.method === 'OPTIONS') return undefined;
    if (presentsSeed(incoming.headers.cookie, seeding.seed)) {
      seeding.delivery.delivered = true;
      return undefined;
    }
    seeding.delivery.injectedRequests++;
    return seeding.seed;
  };

  const switchboard = createServer((incoming, outgoing) => {
    const upstream = state.upstream;
    if (!upstream) {
      incoming.resume();
      outgoing.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      outgoing.end(JSON.stringify({ error: 'No suite server is connected between tests' }));
      return;
    }

    const target = upstreamTarget(upstream, incoming.url ?? '/');
    if (!target) {
      incoming.resume();
      outgoing.writeHead(400, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      outgoing.end(JSON.stringify({ error: 'The request target is not a URL path' }));
      return;
    }

    const seed = injectsSeed(incoming);
    const headers = { ...incoming.headers, host: upstream.host };
    if (seed) headers.cookie = withSeededCookie(incoming.headers.cookie, seed);
    const forward = request(target, { method: incoming.method, headers }, response => {
      const responseHeaders = seed
        ? {
            ...response.headers,
            'set-cookie': withSeededSetCookie(response.headers['set-cookie'], seed),
          }
        : response.headers;
      outgoing.writeHead(response.statusCode ?? 502, responseHeaders);
      response.on('error', () => outgoing.destroy());
      response.pipe(outgoing);
    });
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
    routeTo: (upstream, seed) => {
      state.upstream = new URL(upstream);
      state.seeding = seed && { seed, delivery: { injectedRequests: 0, delivered: false } };
    },
    seedDelivery: () => state.seeding && { ...state.seeding.delivery },
    disconnect: () => {
      state.upstream = undefined;
      state.seeding = undefined;
    },
    close: async () => {
      switchboard.closeAllConnections();
      switchboard.close();
      await once(switchboard, 'close');
    },
  };
}
