import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store';
import { createApp } from '../../server/app';
import { capturedLog } from './captured-log';
import { openTestStore } from './test-store';
import {
  registerModelDownloads,
  ModelDownloadBudget,
  modelMonthlyLimit,
  modelUserMonthlyLimit,
} from '../../server/model/model-downloads';

let directory: string;

const stores: Store[] = [];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'speely-download-test-'));
});

afterEach(async () => {
  for (const s of stores.splice(0)) await s.close();
  await rm(directory, { recursive: true, force: true });
});

// A file path keeps SQLite: those cases open two connections to one ledger file.
async function store(path?: string) {
  const s = path ? await Store.openSqlite(path) : await openTestStore();
  stores.push(s);
  return s;
}

async function login(app: Awaited<ReturnType<typeof createApp>>['app']) {
  const email = `${crypto.randomUUID()}@example.test`;

  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    headers: { origin: 'http://localhost:5173' },
    payload: { name: 'Downloader', email, password: 'test-password-123!' },
  });

  expect(res.statusCode).toBe(200);

  return {
    cookie: res.cookies[0].name + '=' + res.cookies[0].value,
    csrf: res.json().csrf,
    userId: res.json().user.id,
    email,
  };
}

it('reserves before concurrent streams, counts range requests and leaves HEAD free', async () => {
  const s = await store();
  const { app } = await createApp({ store: s });

  const data = Buffer.alloc(128, 42);
  await writeFile(join(directory, 'hf_Qwen_Qwen3-0.6B.Q8_0.gguf'), data);

  await registerModelDownloads(app, s, { root: directory, monthlyBytes: 256 });
  const { cookie } = await login(app);

  try {
    expect(
      (await app.inject({ method: 'HEAD', url: '/models/extractor.gguf', headers: { cookie } }))
        .statusCode,
    ).toBe(200);
    expect(await s.db.prepare('SELECT * FROM model_download_usage').all()).toHaveLength(0);
    const range = await app.inject({
      url: '/models/extractor.gguf',
      headers: { cookie, range: 'bytes=0-7' },
    });

    expect(range.statusCode).toBe(206);
    expect(range.rawPayload).toEqual(data.subarray(0, 8));

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        app.inject({ url: '/models/extractor.gguf', headers: { cookie } }),
      ),
    );
    expect(responses.filter(r => r.statusCode === 200)).toHaveLength(1);
    expect(responses.filter(r => r.statusCode === 429)).toHaveLength(4);
    expect(
      Number(responses.find(r => r.statusCode === 429)!.headers['retry-after']),
    ).toBeGreaterThan(0);
    expect(responses.find(r => r.statusCode === 200)!.rawPayload).toEqual(data);
    expect(
      (await s.db.prepare('SELECT reserved_bytes FROM model_download_usage').get())?.reserved_bytes,
    ).toBe(256);
  } finally {
    await app.close();
  }
});

it('logs what each download delivered: the whole file, a range or nothing new', async () => {
  const ledgerStore = await store();
  const { logger, lines } = capturedLog();
  const { app } = await createApp({ store: ledgerStore, logger });
  await writeFile(join(directory, 'hf_Qwen_Qwen3-0.6B.Q8_0.gguf'), Buffer.alloc(64, 7));
  await registerModelDownloads(app, ledgerStore, { root: directory, monthlyBytes: 1024 });
  const { cookie, userId } = await login(app);

  try {
    const whole = await app.inject({ url: '/models/extractor.gguf', headers: { cookie } });
    await app.inject({ url: '/models/extractor.gguf', headers: { cookie, range: 'bytes=0-7' } });
    await app.inject({
      url: '/models/extractor.gguf',
      headers: { cookie, 'if-none-match': String(whole.headers.etag) },
    });
    await app.inject({ url: '/models/extractor.gguf', headers: { cookie, range: 'bytes=999-' } });
    await vi.waitFor(() =>
      expect(lines.filter(line => line.event === 'model.download')).toHaveLength(4),
    );
  } finally {
    await app.close();
  }

  expect(
    lines
      .filter(line => line.event === 'model.download')
      .map(line => [line.outcome, line.httpStatus, line.fileBytes, line.accountId]),
  ).toEqual([
    ['completed', 200, 64, userId],
    ['partial', 206, 64, userId],
    ['not_modified', 304, 64, userId],
    ['refused', 416, 64, userId],
  ]);
});

it('logs each ticket it issues by account, never the ticket', async () => {
  const ledgerStore = await store();
  const { logger, lines, raw } = capturedLog();
  const { app } = await createApp({ store: ledgerStore, logger });
  await registerModelDownloads(app, ledgerStore, { root: directory });
  const { cookie, csrf, userId } = await login(app);

  try {
    const ticket = await app.inject({
      method: 'POST',
      url: '/api/model-download-ticket',
      headers: { origin: 'http://localhost:5173', cookie, 'x-csrf-token': csrf },
    });
    expect(ticket.statusCode).toBe(200);
    expect(lines.filter(line => line.event === 'model.ticket_issued')).toEqual([
      expect.objectContaining({ accountId: userId }),
    ]);
    expect(raw.join('')).not.toContain(ticket.json().token);
  } finally {
    await app.close();
  }
});

it('retains limits across connections and separates calendar months', async () => {
  const path = join(directory, 'usage.sqlite');
  const first = await store(path);

  await first.db
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run('test-user', 'budget@example.test', 'Budget', 'not-a-real-password');
  const a = await ModelDownloadBudget.create(first, 200, 200);

  const now = new Date('2026-09-30T23:59:59Z');
  await a.reserve('test-user', 150, { now });

  const b = await ModelDownloadBudget.create(await store(path), 200);
  await expect(b.reserve('test-user', 51, { now })).rejects.toThrow('한도');
  expect((await b.reserve('test-user', 50, { now })).reservedBytes).toBe(200);
  expect(
    (await b.reserve('test-user', 200, { now: new Date('2026-10-01T00:00:00Z') })).reservedBytes,
  ).toBe(200);
});

it('returns an unavailable model without spending budget and supports disabling new downloads', async () => {
  const s = await store(),
    { app } = await createApp({ store: s });

  await registerModelDownloads(app, s, { root: directory, monthlyBytes: 0 });

  const { cookie } = await login(app);

  try {
    expect(
      (await app.inject({ url: '/models/extractor.gguf', headers: { cookie } })).statusCode,
    ).toBe(503);
    expect(await s.db.prepare('SELECT * FROM model_download_usage').all()).toHaveLength(0);
    await writeFile(join(directory, 'hf_Qwen_Qwen3-0.6B.Q8_0.gguf'), Buffer.alloc(10));
    expect(
      (await app.inject({ url: '/models/extractor.gguf', headers: { cookie } })).statusCode,
    ).toBe(429);
  } finally {
    await app.close();
  }
});

it('fails closed for malformed operator limits', () => {
  for (const value of ['-1', 'NaN', '1.5', 'Infinity', '9007199254740992'])
    expect(() => modelMonthlyLimit(value)).toThrow();

  expect(modelMonthlyLimit('0')).toBe(0);
  expect(modelMonthlyLimit(undefined)).toBe(100 * 1024 ** 3);

  for (const value of ['-1', 'NaN', '1.5', 'Infinity', '9007199254740992'])
    expect(() => modelUserMonthlyLimit(value)).toThrow();

  expect(modelUserMonthlyLimit('0')).toBe(0);
  expect(modelUserMonthlyLimit(undefined)).toBe(5 * 1024 ** 3);
});

it('shares a user budget across sessions and tickets without charging other users for rejected attempts', async () => {
  const s = await store(),
    { app } = await createApp({ store: s });

  await writeFile(join(directory, 'hf_Qwen_Qwen3-0.6B.Q8_0.gguf'), Buffer.alloc(16, 42));
  await registerModelDownloads(app, s, { root: directory, monthlyBytes: 64, userMonthlyBytes: 32 });

  try {
    const a = await login(app),
      b = await login(app);

    const second = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: 'http://localhost:5173' },
      payload: { email: a.email, password: 'test-password-123!' },
    });

    expect(second.statusCode).toBe(200);
    const cookie = second.cookies[0].name + '=' + second.cookies[0].value;

    const ticket = await app.inject({
      method: 'POST',
      url: '/api/model-download-ticket',
      headers: { cookie, origin: 'http://localhost:5173', 'x-csrf-token': second.json().csrf },
    });

    expect(ticket.statusCode).toBe(200);

    const results = await Promise.all([
      app.inject({ url: '/models/extractor.gguf', headers: { cookie: a.cookie } }),
      app.inject({
        url: '/models/extractor.gguf',
        headers: { 'x-speely-download-token': ticket.json().token },
      }),
      app.inject({ url: '/models/extractor.gguf', headers: { cookie, range: 'bytes=0-1' } }),
    ]);

    expect(results.filter(r => [200, 206].includes(r.statusCode))).toHaveLength(2);
    const rejected = results.find(r => r.statusCode === 429)!;
    expect(rejected.json().error).toContain('내 계정');
    expect(Number(rejected.headers['retry-after'])).toBeGreaterThan(0);
    expect(
      await s.db.prepare('SELECT reserved_bytes,requests FROM model_download_usage').get(),
    ).toMatchObject({ reserved_bytes: 32, requests: 2 });
    expect(
      await s.db
        .prepare('SELECT reserved_bytes,requests FROM model_download_user_usage WHERE user_id=?')
        .get(a.userId),
    ).toMatchObject({ reserved_bytes: 32, requests: 2 });
    expect(
      (await app.inject({ method: 'HEAD', url: '/models/extractor.gguf', headers: { cookie } }))
        .statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ url: '/models/extractor.gguf', headers: { cookie: b.cookie } }))
        .statusCode,
    ).toBe(200);
    expect(
      (await s.db.prepare('SELECT reserved_bytes FROM model_download_usage').get())?.reserved_bytes,
    ).toBe(48);
    expect(
      (
        await s.db
          .prepare('SELECT reserved_bytes FROM model_download_user_usage WHERE user_id=?')
          .get(b.userId)
      )?.reserved_bytes,
    ).toBe(16);
  } finally {
    await app.close();
  }
});

it('retains per-user usage after restart, rolls over UTC months and rolls back invalid users', async () => {
  const path = join(directory, 'per-user.sqlite'),
    a = await store(path);

  await a.db
    .prepare('INSERT INTO users VALUES(?,?,?,?)')
    .run('test-user', 'budget@example.test', 'Budget', 'not-a-real-password');
  const now = new Date('2026-09-30T23:59:59Z');
  await (await ModelDownloadBudget.create(a, 1000, 100)).reserve('test-user', 100, { now });

  const b = await store(path),
    budget = await ModelDownloadBudget.create(b, 1000, 100);

  await expect(budget.reserve('test-user', 1, { now })).rejects.toThrow('내 계정');
  await expect(budget.reserve('unknown-user', 10, { now })).rejects.toThrow();
  expect(
    (await b.db.prepare('SELECT reserved_bytes FROM model_download_usage').get())?.reserved_bytes,
  ).toBe(100);
  expect(
    (await budget.reserve('test-user', 100, { now: new Date('2026-10-01T00:00:00Z') }))
      .reservedBytes,
  ).toBe(100);
  expect(
    (await b.db.prepare('SELECT COUNT(*) AS count FROM model_download_user_usage').get())?.count,
  ).toBe(2);
});

it('blocks anonymous requests before charging budget and binds one-use tickets to live sessions', async () => {
  const s = await store(),
    { app } = await createApp({ store: s });

  await writeFile(join(directory, 'hf_Qwen_Qwen3-0.6B.Q8_0.gguf'), Buffer.alloc(16, 42));
  await registerModelDownloads(app, s, { root: directory, monthlyBytes: 160 });

  try {
    for (const method of ['GET', 'HEAD'] as const)
      expect((await app.inject({ method, url: '/models/extractor.gguf' })).statusCode).toBe(401);

    expect(await s.db.prepare('SELECT * FROM model_download_usage').all()).toHaveLength(0);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/model-download-ticket',
          headers: { origin: 'http://localhost:5173' },
        })
      ).statusCode,
    ).toBe(401);
    const { cookie, csrf } = await login(app);

    const issue = () =>
      app.inject({
        method: 'POST',
        url: '/api/model-download-ticket',
        headers: { cookie, origin: 'http://localhost:5173', 'x-csrf-token': csrf },
      });

    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/model-download-ticket',
          headers: { cookie, origin: 'http://localhost:5173' },
        })
      ).statusCode,
    ).toBe(403);

    const first = await issue();
    expect(first.statusCode).toBe(200);

    const headers = { 'x-speely-download-token': first.json().token };
    expect(
      (await app.inject({ method: 'HEAD', url: '/models/extractor.gguf', headers })).statusCode,
    ).toBe(200);

    const results = await Promise.all([
      app.inject({ url: '/models/extractor.gguf', headers }),
      app.inject({ url: '/models/extractor.gguf', headers }),
    ]);

    expect(results.map(r => r.statusCode).sort()).toEqual([200, 401]);
    const revoked = await issue();

    await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie, origin: 'http://localhost:5173', 'x-csrf-token': csrf },
    });

    expect(
      (
        await app.inject({
          url: '/models/extractor.gguf',
          headers: { 'x-speely-download-token': revoked.json().token },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (await app.inject({ url: '/models/extractor.gguf', headers: { cookie } })).statusCode,
    ).toBe(401);
    expect(
      (await s.db.prepare('SELECT reserved_bytes FROM model_download_usage').get())?.reserved_bytes,
    ).toBe(16);
  } finally {
    await app.close();
  }
});

it('expires and replaces tickets, rejects forged tickets and cross-site cookie downloads', async () => {
  const s = await store(),
    { app } = await createApp({ store: s });

  await writeFile(join(directory, 'hf_Qwen_Qwen3-0.6B.Q8_0.gguf'), Buffer.alloc(16));
  await registerModelDownloads(app, s, { root: directory });

  try {
    const { cookie, csrf } = await login(app);

    const issue = () =>
      app.inject({
        method: 'POST',
        url: '/api/model-download-ticket',
        headers: { cookie, origin: 'http://localhost:5173', 'x-csrf-token': csrf },
      });

    const a = (await issue()).json().token,
      b = (await issue()).json().token;

    for (const token of [a, 'forged'])
      expect(
        (
          await app.inject({
            url: '/models/extractor.gguf',
            headers: { cookie, 'x-speely-download-token': token },
          })
        ).statusCode,
      ).toBe(401);

    expect(
      (
        await app.inject({
          url: '/models/extractor.gguf',
          headers: { cookie, 'sec-fetch-site': 'cross-site' },
        })
      ).statusCode,
    ).toBe(403);

    const original = Date.now;
    Date.now = () => original() + 61000;

    try {
      expect(
        (
          await app.inject({
            url: '/models/extractor.gguf',
            headers: { 'x-speely-download-token': b },
          })
        ).statusCode,
      ).toBe(401);
    } finally {
      Date.now = original;
    }

    expect(await s.db.prepare('SELECT * FROM model_download_usage').all()).toHaveLength(0);
    expect(
      (await app.inject({ url: '/models/extractor.gguf', headers: { cookie } })).statusCode,
    ).toBe(200);
  } finally {
    await app.close();
  }
});
