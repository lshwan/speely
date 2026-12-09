import {
  createServer as createHttpServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { createServer as createNetServer, type Server } from 'node:net';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { caseTraces } from '../acceptance/helpers/case-traces';
import { isDroppedConnection } from '../acceptance/helpers/dropped-connections';
import type { Mailbox } from '../acceptance/helpers/mailbox';
import { accountRegistry } from '../acceptance/helpers/synthetic-accounts';

type FakeDeployment = {
  origin: string;
  accounts: Map<string, string>;
  loginRequests: () => number;
  close: () => Promise<void>;
};

type DeploymentOptions = { droppedConnections: number; loginStatus?: number };

const credentialsSchema = z.object({ email: z.string(), password: z.string() });

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function answer(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

/** Login and account deletion as the deployment answers them; the first connections close before any answer. */
async function fakeDeployment({
  droppedConnections,
  loginStatus,
}: DeploymentOptions): Promise<FakeDeployment> {
  const accounts = new Map<string, string>();
  const sessions = new Map<string, string>();
  let loginRequests = 0;

  const answerRequest = async (request: IncomingMessage, response: ServerResponse) => {
    const body = await readBody(request);
    if (request.url === '/api/auth/login') {
      loginRequests++;
      if (loginStatus !== undefined) return answer(response, loginStatus, {});
      const { email, password } = credentialsSchema.parse(body);
      if (accounts.get(email) !== password) return answer(response, 401, {});
      const csrf = randomUUID();
      sessions.set(csrf, email);
      return answer(response, 200, { csrf, user: { id: randomUUID() } });
    }
    const email = sessions.get(String(request.headers['x-csrf-token']));
    if (request.url === '/api/account/delete' && email !== undefined) {
      accounts.delete(email);
      return answer(response, 200, {});
    }
    answer(response, 401, {});
  };
  const http = createHttpServer((request, response) => {
    // A request the fake cannot parse answers 500, so the case under test fails on the status.
    void answerRequest(request, response).catch(() => answer(response, 500, {}));
  });

  let connectionsLeftToDrop = droppedConnections;
  const tcp: Server = createNetServer(socket => {
    if (connectionsLeftToDrop > 0) {
      connectionsLeftToDrop--;
      socket.destroy();
      return;
    }
    http.emit('connection', socket);
  });

  await new Promise<void>(resolve => tcp.listen(0, '127.0.0.1', resolve));
  const address = tcp.address();
  if (address === null || typeof address === 'string')
    throw new Error('fake deployment has no port');
  const { port } = address;

  return {
    origin: `http://127.0.0.1:${port}`,
    accounts,
    loginRequests: () => loginRequests,
    close: async () => {
      http.closeAllConnections();
      await new Promise(resolve => tcp.close(resolve));
    },
  };
}

const mailbox: Mailbox = {
  newAddress: () => `synthetic-${randomUUID()}@example.test`,
  awaitToken: () => Promise.reject(new Error('cleanup reads no mail')),
};

async function cleanUpOne(deployment: FakeDeployment): Promise<void> {
  const { registry, cleanUp } = accountRegistry(mailbox);
  const account = registry.create('Synthetic cleanup');
  deployment.accounts.set(account.email, account.password);
  await cleanUp({ origin: deployment.origin, traces: caseTraces(deployment.origin) });
}

describe('acceptance account cleanup', () => {
  const deployments: FakeDeployment[] = [];
  const start = async (options: DeploymentOptions) => {
    const deployment = await fakeDeployment(options);
    deployments.push(deployment);
    return deployment;
  };

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(deployments.splice(0).map(deployment => deployment.close()));
  });

  it('retries a dropped connection, says so, and leaves no account', async () => {
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const deployment = await start({ droppedConnections: 1 });

    await cleanUpOne(deployment);

    expect(deployment.accounts.size).toBe(0);
    expect(warnings).toHaveBeenCalledOnce();
    expect(String(warnings.mock.calls[0][0])).toMatch(/^Connection dropped on attempt 1 of 3/);
  });

  it('does not retry an HTTP refusal and reports the account as left', async () => {
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const deployment = await start({ droppedConnections: 0, loginStatus: 403 });

    await expect(cleanUpOne(deployment)).rejects.toThrow(/Cleanup left accounts on the deployment/);

    expect(deployment.loginRequests()).toBe(1);
    expect(deployment.accounts.size).toBe(1);
    expect(warnings).not.toHaveBeenCalled();
  });

  it('fails once every attempt dropped, with the account still there', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const deployment = await start({ droppedConnections: 3 });

    await expect(cleanUpOne(deployment)).rejects.toThrow(/connection dropped on all 3 attempts/);

    expect(deployment.accounts.size).toBe(1);
  }, 10_000);

  it('counts only connection-level failures as dropped', () => {
    const dropped = [
      'apiRequestContext.post: Client network socket disconnected before secure TLS connection was established',
      'apiRequestContext.post: read ECONNRESET',
      'apiRequestContext.post: connect ECONNREFUSED 127.0.0.1:443',
      'apiRequestContext.post: getaddrinfo EAI_AGAIN staging.speely.app',
      'apiRequestContext.post: socket hang up',
    ];
    const answered = [
      'apiRequestContext.post: Request timed out after 30000ms',
      'expect(received)',
    ];
    for (const message of dropped) expect(isDroppedConnection(new Error(message))).toBe(true);
    for (const message of answered) expect(isDroppedConnection(new Error(message))).toBe(false);
    expect(isDroppedConnection('ECONNRESET')).toBe(false);
  });
});
