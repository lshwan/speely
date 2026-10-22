import { jevEndpoint } from '../../server/model/jev-client';
import { syntheticJevKey, syntheticJevResponse } from './synthetic-jev';

// Preloaded into a device suite's server only (node --import): Jev requests are answered here and never leave the machine.
if (process.env.TYPESAFE_API_KEY !== syntheticJevKey)
  throw new Error(`the synthetic Jev runs only with TYPESAFE_API_KEY=${syntheticJevKey}`);

const upstreamFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (new URL(url).hostname !== new URL(jevEndpoint).hostname) return upstreamFetch(input, init);
  if (url !== jevEndpoint) throw new Error('the synthetic Jev answers only the Jev endpoint');

  // server/model/jev-client.ts always sends a JSON string body.
  if (typeof init?.body !== 'string') throw new Error('unexpected Jev request body');
  init.signal?.throwIfAborted();
  return new Response(syntheticJevResponse(init.body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};
