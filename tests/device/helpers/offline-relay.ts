import { createServer, connect, type Socket } from 'node:net';

/** A TCP relay between the phone and the suite server that a test can cut, closing the connections the app keeps alive. */
export type OfflineRelay = {
  disconnect: () => void;
  reconnect: () => void;
  close: () => Promise<void>;
};

export async function startOfflineRelay({
  port,
  serverPort,
}: {
  port: number;
  serverPort: number;
}): Promise<OfflineRelay> {
  const state = { online: true };
  const openSockets = new Set<Socket>();

  const track = (socket: Socket) => {
    openSockets.add(socket);
    socket.on('close', () => openSockets.delete(socket));
    // A reset from either side is how the phone sees the cut; the other side closes with it.
    socket.on('error', () => socket.destroy());
  };

  const relay = createServer(incoming => {
    track(incoming);
    if (!state.online) {
      incoming.destroy();
      return;
    }

    const upstream = connect(serverPort, '127.0.0.1');
    track(upstream);
    incoming.pipe(upstream).pipe(incoming);
    incoming.on('close', () => upstream.destroy());
    upstream.on('close', () => incoming.destroy());
  });

  await new Promise<void>((resolve, reject) => {
    relay.once('error', reject);
    relay.listen(port, '127.0.0.1', resolve);
  });

  const dropAll = () => {
    for (const socket of openSockets) socket.destroy();
  };

  return {
    disconnect: () => {
      state.online = false;
      dropAll();
    },
    reconnect: () => {
      state.online = true;
    },
    close: () =>
      new Promise<void>(resolve => {
        dropAll();
        relay.close(() => resolve());
      }),
  };
}
