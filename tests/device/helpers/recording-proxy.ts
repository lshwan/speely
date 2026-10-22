import { createServer, request as forwardRequest, type IncomingMessage } from 'node:http';
import { performance } from 'node:perf_hooks';

/** One request the phone sent through the proxy: its path (no query), timing and how its response ended. */
export type ProxiedRequest = {
  method: string;
  path: string;
  isRangeRequest: boolean;
  status: number;
  startedAtMs: number;
  finishedAtMs: number;
  responseBytes: number;
  outcome: 'completed' | 'interrupted';
};

/** An HTTP proxy between the phone and the suite server that records each request and can cut one response once. */
export type RecordingProxy = {
  requests: () => ReadonlyArray<ProxiedRequest>;
  /** Cut the next response to this path after this many body bytes, as a dropped connection. */
  interruptNextResponse: (cut: { path: string; afterBytes: number }) => void;
  close: () => Promise<void>;
};

const badGatewayStatus = 502;

function pathOf(incoming: IncomingMessage): string {
  return new URL(incoming.url ?? '/', 'http://proxy.invalid').pathname;
}

export async function startRecordingProxy({
  port,
  serverPort,
}: {
  port: number;
  serverPort: number;
}): Promise<RecordingProxy> {
  const recorded: ProxiedRequest[] = [];
  const pendingCut: { path: string; afterBytes: number }[] = [];

  const proxy = createServer((incoming, outgoing) => {
    const startedAtMs = performance.now();
    const path = pathOf(incoming);
    const cutIndex = pendingCut.findIndex(cut => cut.path === path);
    const cut = cutIndex === -1 ? undefined : pendingCut.splice(cutIndex, 1)[0];
    const progress = { status: badGatewayStatus, responseBytes: 0 };

    outgoing.once('close', () => {
      recorded.push({
        method: incoming.method ?? 'GET',
        path,
        isRangeRequest: incoming.headers.range !== undefined,
        status: progress.status,
        startedAtMs,
        finishedAtMs: performance.now(),
        responseBytes: progress.responseBytes,
        outcome: outgoing.writableFinished ? 'completed' : 'interrupted',
      });
      // A phone that drops the connection leaves the upstream body flowing into nowhere; stop it.
      if (!outgoing.writableFinished) upstream.destroy();
    });

    const upstream = forwardRequest(
      {
        host: '127.0.0.1',
        port: serverPort,
        method: incoming.method,
        path: incoming.url,
        headers: incoming.headers,
      },
      upstreamResponse => {
        progress.status = upstreamResponse.statusCode ?? badGatewayStatus;
        outgoing.writeHead(progress.status, upstreamResponse.headers);
        upstreamResponse.on('data', (chunk: Buffer) => {
          progress.responseBytes += chunk.length;
          if (cut && progress.responseBytes >= cut.afterBytes) {
            upstreamResponse.destroy();
            outgoing.destroy();
          }
        });
        upstreamResponse.pipe(outgoing);
      },
    );
    upstream.on('error', () => {
      if (outgoing.headersSent) outgoing.destroy();
      else outgoing.writeHead(badGatewayStatus).end();
    });
    incoming.pipe(upstream);
  });

  await new Promise<void>((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(port, '127.0.0.1', resolve);
  });

  return {
    requests: () => [...recorded],
    interruptNextResponse: cut => {
      pendingCut.push(cut);
    },
    close: () =>
      new Promise<void>(resolve => {
        proxy.closeAllConnections();
        proxy.close(() => resolve());
      }),
  };
}
