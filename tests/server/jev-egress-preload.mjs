// Loaded with `node --import` into the server under test: every fetch to a non-loopback host goes to
// the recording stand-in instead, so no request can reach the real Jev or any other outside service.
const recorder = new URL(process.env.SPEELY_JEV_EGRESS_RECORDER ?? '');
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
const originalFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const target = new URL(request.url);
  if (loopbackHosts.has(target.hostname) || target.origin === recorder.origin)
    return originalFetch(request);

  const forwarded = new Request(new URL('/egress', recorder), request);
  forwarded.headers.set('x-egress-original-url', request.url);
  return originalFetch(forwarded);
};
