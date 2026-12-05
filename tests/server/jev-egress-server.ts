import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { answeredJevBody, type JevDoubleAnswer } from './jev-double';

const runCommand = promisify(execFile);

const preloadPath = resolve('tests/server/jev-egress-preload.mjs');

const serverStartTimeoutMs = 60000;

const serverStopTimeoutMs = 10000;

const healthPollIntervalMs = 200;

/** The port the production image's server listens on inside its container (Dockerfile EXPOSE). */
const containerPort = 8787;

/** One request the server under test sent off the machine, as the recording stand-in received it. */
export type RecordedEgress = {
  originalUrl: string;
  headerNames: readonly string[];
  authorization: string | undefined;
  body: string;
};

export type JevRecorder = {
  url: string;
  recorded: readonly RecordedEgress[];
  close: () => Promise<void>;
};

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

async function listenOnFreePort(server: Server, host: string): Promise<number> {
  server.listen(0, host);
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string')
    throw new Error('a TCP listener reported no port');
  return address.port;
}

async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>(done => server.close(() => done()));
}

/** A local stand-in for Jev: it records every forwarded request and answers Jev's contract with `answer`; anything not addressed to `jevUrl` gets a 502. */
export async function startJevRecorder(options: {
  jevUrl: string;
  answer: JevDoubleAnswer;
  listenHost: string;
  advertisedHost: string;
}): Promise<JevRecorder> {
  const recorded: RecordedEgress[] = [];

  const respond = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const body = await readBody(request);
    const originalUrl = String(request.headers['x-egress-original-url'] ?? '');
    recorded.push({
      originalUrl,
      headerNames: Object.keys(request.headers).sort(),
      authorization: request.headers.authorization,
      body,
    });

    if (originalUrl !== options.jevUrl) {
      response.writeHead(502).end();
      return;
    }

    try {
      const answered = answeredJevBody(body, options.answer);
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(answered);
    } catch {
      // A body outside Jev's contract is still recorded; the server sees a failed upstream.
      response.writeHead(400).end();
    }
  };

  // An aborted upload only drops that connection; the server under test sees a network error.
  const server = createServer((request, response) => {
    respond(request, response).catch(() => response.destroy());
  });

  const port = await listenOnFreePort(server, options.listenHost);

  return {
    url: `http://${options.advertisedHost}:${port}`,
    recorded,
    close: () => closeServer(server),
  };
}

async function freePort(): Promise<number> {
  const probe = createServer();
  const port = await listenOnFreePort(probe, '127.0.0.1');
  await closeServer(probe);
  return port;
}

async function waitForHealth(origin: string, hasExited: () => boolean): Promise<void> {
  const deadline = Date.now() + serverStartTimeoutMs;

  while (Date.now() < deadline) {
    if (hasExited()) throw new Error('the server under test exited before it was healthy');
    try {
      if ((await fetch(`${origin}/api/health`)).ok) return;
    } catch {
      // Refused until the server listens; the deadline reports a server that never comes up.
    }
    await new Promise(done => setTimeout(done, healthPollIntervalMs));
  }

  throw new Error(`the server under test was not healthy within ${serverStartTimeoutMs} ms`);
}

export type ServerUnderTest = { origin: string; stop: () => Promise<void> };

/** The settings production sets on the VM (infra/locals.tf), minus mail, tracing and app links, plus the stand-in recorder. */
function productionEnvironment(options: {
  port: number;
  jevKey: string;
  recorderUrl: string;
  allowedOrigin: string;
  databasePath: string;
  privacyLogDirectory: string;
  listenHost: string;
}): Record<string, string> {
  return {
    NODE_ENV: 'production',
    PORT: String(options.port),
    TYPESAFE_API_KEY: options.jevKey,
    SPEELY_JEV_EGRESS_RECORDER: options.recorderUrl,
    SPEELY_DB: options.databasePath,
    SPEELY_PRIVACY_LOG_DIRECTORY: options.privacyLogDirectory,
    SPEELY_ORIGINS: options.allowedOrigin,
    SPEELY_LISTEN_HOST: options.listenHost,
    SPEELY_LOG_LEVEL: 'info',
  };
}

async function stopProcess(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  server.kill('SIGTERM');
  const timer = setTimeout(() => server.kill('SIGKILL'), serverStopTimeoutMs);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `server/index.ts`, the production image's entry point, with production settings and the egress preload. */
export async function startEntryPointServer(options: {
  jevKey: string;
  recorderUrl: string;
  allowedOrigin: string;
}): Promise<ServerUnderTest> {
  const port = await freePort();
  const directory = await mkdtemp(join(tmpdir(), 'speely-jev-egress-'));
  const environment = productionEnvironment({
    ...options,
    port,
    databasePath: join(directory, 'ledger.sqlite'),
    privacyLogDirectory: join(directory, 'privacy-log'),
    listenHost: '127.0.0.1',
  });

  // tsx through node directly, not npx: SIGTERM must reach the server process itself.
  const server = spawn(
    process.execPath,
    ['--import', 'tsx', '--import', preloadPath, 'server/index.ts'],
    { stdio: 'ignore', env: { PATH: process.env.PATH ?? '', ...environment } },
  );
  const origin = `http://127.0.0.1:${port}`;
  const stop = async () => {
    await stopProcess(server);
    await rm(directory, { recursive: true, force: true });
  };

  try {
    await waitForHealth(origin, () => server.exitCode !== null);
  } catch (error) {
    await stop();
    throw error;
  }
  return { origin, stop };
}

/** Runs a built production image unchanged except for the mounted egress preload; the recorder must be reachable from the container. */
export async function startImageServer(options: {
  image: string;
  jevKey: string;
  recorderUrl: string;
  allowedOrigin: string;
}): Promise<ServerUnderTest> {
  const port = await freePort();
  const containerName = `speely-jev-egress-${randomUUID()}`;
  const environment = productionEnvironment({
    ...options,
    port: containerPort,
    databasePath: '/app/.data/ledger.sqlite',
    privacyLogDirectory: '/app/.data/privacy-log',
    listenHost: '0.0.0.0',
  });

  await runCommand('docker', [
    'run',
    '--detach',
    '--rm',
    '--name',
    containerName,
    '--publish',
    `127.0.0.1:${port}:${containerPort}`,
    '--add-host',
    'host.docker.internal:host-gateway',
    '--volume',
    `${preloadPath}:/egress/preload.mjs:ro`,
    '--env',
    'NODE_OPTIONS=--import=/egress/preload.mjs',
    ...Object.entries(environment).flatMap(([name, setting]) => ['--env', `${name}=${setting}`]),
    options.image,
  ]);

  const origin = `http://127.0.0.1:${port}`;
  const stop = async () => {
    await runCommand('docker', ['rm', '--force', containerName]);
  };

  try {
    await waitForHealth(origin, () => false);
  } catch (error) {
    await stop();
    throw error;
  }
  return { origin, stop };
}

export type ApiSession = {
  userId: string;
  post: (path: string, body: unknown) => Promise<Response>;
  get: (path: string) => Promise<Response>;
};

const registrationSchema = z.object({ user: z.object({ id: z.string() }), csrf: z.string() });

function sessionCookie(response: Response): string {
  return response.headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0])
    .join('; ');
}

/** Registers a synthetic account through the API and returns a session that sends its cookie and CSRF token. */
export async function registerAccount(options: {
  origin: string;
  allowedOrigin: string;
  name: string;
  email: string;
  /** The categorization agreement given at sign-up; left out, the account never agreed. */
  categoryConsent?: string;
}): Promise<ApiSession> {
  const registration = await fetch(`${options.origin}/api/auth/register`, {
    method: 'POST',
    headers: { origin: options.allowedOrigin, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: options.name,
      email: options.email,
      password: `synthetic-password-${randomUUID()}`,
      categoryConsent: options.categoryConsent,
    }),
  });
  if (!registration.ok) throw new Error(`registration failed with ${registration.status}`);
  const { user, csrf } = registrationSchema.parse(await registration.json());
  const headers = { origin: options.allowedOrigin, cookie: sessionCookie(registration) };

  return {
    userId: user.id,
    post: (path, body) =>
      fetch(`${options.origin}/api${path}`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify(body),
      }),
    get: path => fetch(`${options.origin}/api${path}`, { headers }),
  };
}
