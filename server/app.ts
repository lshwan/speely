import { JevCategories } from './model/jev-category';
import type { CategorizationLog } from './telemetry/categorization-log';
import { JevClient } from './model/jev-client';
import {
  registerEmailVerificationApi,
  type VerificationMailDelivery,
} from './account/email-verification-api';
import Fastify, { LogController, type FastifyBaseLogger } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import cors from '@fastify/cors';
import { createAuthService } from './auth/service';
import { registerAuthRoutes } from './auth/routes';
import { findActiveSession, sessionCookieName, sessionTokenHash } from './auth/sessions';
import {
  recoveryConfirmPath,
  recoveryRequestPath,
  registerAccountRoutes,
  registerPasswordRecoveryRoutes,
} from './account/routes';
import { createPasswordRecoveryService, type RecoveryMailDelivery } from './account/service';
import { registerGroupRoutes } from './groups/routes';
import { registerLedgerRoutes } from './ledger/routes';
import { registerDiaryRoutes } from './diary/routes';
import { registerExtractionRoutes } from './extraction/routes';
import { registerAppLinkRoutes } from './app-links/routes';
import { registerPolicyPageRoutes } from './policy-pages/routes';
import type { AppLinkConfig } from './app-links/app-link-config';
import { z } from 'zod';
import { Store } from './store';
import { accountOrAddressKey, requestsPerMinuteForKey } from './rate-limit-keys';
import { ApiError, DuplicateReviewError } from './api-errors';
import { AiService } from './model/ai';
import { startPrivacyLogDelivery } from './backup/privacy-log';
import { isRecoveryQuarantined } from './backup/backup';
import { logError, logEvent, logRefusal, silentLogger } from './telemetry/server-logger';
import { registerRequestTelemetry, traceIdHeader } from './telemetry/request-telemetry';
import { traceAsyncStep } from './telemetry/tracing';

// Above the Google load balancer's 600 s backend keepalive: closing first races its reuse into 502s.
const idleConnectionTimeoutMs = 620_000;

const unknownRouteMessage = '요청한 기능을 찾지 못했어요. 앱을 최신 버전으로 업데이트해 주세요.';

export async function createApp(
  options: {
    store?: Store;
    production?: boolean;
    origins?: string[];
    trustProxy?: string;
    verificationMail?: VerificationMailDelivery;
    recoveryMail?: RecoveryMailDelivery;
    appLinks?: AppLinkConfig;
    jevApiKey?: string;
    jevFetch?: typeof fetch;
    privacyLog?: { directory: string; onFailure?: (error: unknown) => void };
    logger?: FastifyBaseLogger;
    categorizationLog?: CategorizationLog;
  } = {},
) {
  const store = options.store ?? (await Store.openSqlite());
  const logger = options.logger ?? silentLogger();

  // An old snapshot may restore withdrawn consent or removed memberships.
  // Keep recovery inspection possible locally, but never serve it in production.
  if (options.production && (await isRecoveryQuarantined(store.db))) {
    if (!options.store) await store.close();
    throw new Error(
      'Restored database is quarantined: reconcile post-backup privacy and access changes before production startup.',
    );
  }

  const jev = new JevClient(store, {
    apiKey: options.jevApiKey,
    request: options.jevFetch,
    logger,
  });
  const ai = new AiService(store, jev);
  const auth = await createAuthService(store);
  const categories = new JevCategories(jev, options.categorizationLog);
  const privacyLog = options.privacyLog
    ? await startPrivacyLogDelivery(store.db, options.privacyLog.directory, {
        onFailure: options.privacyLog.onFailure,
        logger,
      }).catch(async (error: unknown) => {
        if (!options.store) await store.close();
        throw error;
      })
    : undefined;
  const app = Fastify({
    loggerInstance: logger,
    // Requests are logged once, allow-listed, by registerRequestTelemetry.
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 256 * 1024,
    trustProxy: options.trustProxy ?? false,
    keepAliveTimeout: idleConnectionTimeoutMs,
  });
  const origins = options.origins ?? [
    'http://127.0.0.1:5173',
    'http://localhost:5173',
    'http://127.0.0.1:8787',
    'capacitor://localhost',
    'https://localhost',
  ];
  registerRequestTelemetry(app);
  await app.register(cookie);

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        upgradeInsecureRequests: options.production ? [] : null,
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  });

  await app.register(cors, { origin: origins, credentials: true, exposedHeaders: [traceIdHeader] });
  await app.register(rateLimit, {
    max: requestsPerMinuteForKey,
    keyGenerator: accountOrAddressKey,
    timeWindow: '1 minute',
    onExceeded: (request, key) => {
      const route = request.routeOptions.url ?? 'unmatched';
      const bucket = key.startsWith('account:') ? 'account' : 'address';
      logEvent(request.log, { event: 'rate_limit.hit', route, bucket });
      if (route === '/api/auth/login')
        logEvent(request.log, { event: 'account.sign_in_refused', reason: 'rate_limited' });
    },
  });
  app.decorateRequest('userId', '');
  app.decorateRequest('sessionIssuedAtMs', 0);

  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');

    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.headers.origin;
      if (!origin || !origins.includes(origin))
        throw new ApiError(403, '허용되지 않은 요청 출처입니다.');
    }

    // The router accepts percent-encoded static path characters. Use its
    // matched API route so aliases receive identical authentication and CSRF.
    // Preserve raw unknown-API handling for the static-file fallback.
    const matchedPath = req.routeOptions.url;
    const path = matchedPath?.startsWith('/api/') ? matchedPath : req.url.split('?')[0];

    if (
      path === '/api/health' ||
      path === '/api/auth/register' ||
      path === '/api/auth/login' ||
      path === '/api/account/deletion-result' ||
      path === recoveryRequestPath ||
      path === recoveryConfirmPath ||
      req.method === 'OPTIONS'
    )
      return;

    if (!path.startsWith('/api/')) return;
    const token = req.cookies[sessionCookieName];
    if (!token) throw new ApiError(401, '로그인이 필요합니다.');
    const session = await traceAsyncStep('auth.session_check', async () =>
      findActiveSession(store.db, sessionTokenHash(token)),
    );
    if (!session) throw new ApiError(401, '로그인이 만료되었습니다.');
    req.userId = session.userId;
    req.sessionIssuedAtMs = session.issuedAtMs;

    if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-csrf-token'] !== session.csrf)
      throw new ApiError(403, '요청을 확인할 수 없습니다.');
  });

  app.setErrorHandler((error, request, reply) => {
    logRefusal(request.log, error);
    if (error instanceof z.ZodError)
      return reply.code(400).send({
        error: '입력 형식을 확인하세요.',
        fields: error.issues.map(i => i.path.join('.')),
      });

    if (error instanceof DuplicateReviewError)
      return reply.code(409).send({ error: error.message, duplicateReviews: error.reviews });

    if (error instanceof ApiError)
      return reply.code(error.statusCode).send({ error: error.message });
    const status =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? Number(error.statusCode)
        : 500;
    if (!(status >= 400 && status < 500))
      logError(request.log, error, request.routeOptions.url ?? 'unmatched');
    return reply
      .code(status >= 400 && status < 500 ? status : 500)
      .send({ error: status === 429 ? '잠시 후 다시 시도하세요.' : '요청을 처리하지 못했습니다.' });
  });

  // An installed app older or newer than the server may call a route it lacks; it shows this text.
  app.setNotFoundHandler((request, reply) =>
    request.url.startsWith('/api/')
      ? reply.code(404).send({ error: unknownRouteMessage })
      : reply.code(404).type('text/plain; charset=utf-8').send('Not Found'),
  );

  app.get('/api/health', async () => ({ ok: true }));
  registerLedgerRoutes(app, store, categories);
  registerExtractionRoutes(app, store, jev);
  registerAuthRoutes(app, { auth, secureCookies: options.production ?? false });
  registerAccountRoutes(app, store, privacyLog);
  registerGroupRoutes(app, store);
  registerDiaryRoutes(app, store, { ai, jev });
  await registerEmailVerificationApi(app, store, options.verificationMail);
  registerPasswordRecoveryRoutes(
    app,
    await createPasswordRecoveryService(store, options.recoveryMail),
  );
  if (options.appLinks) registerAppLinkRoutes(app, options.appLinks);
  await registerPolicyPageRoutes(app);

  app.addHook('onClose', async () => {
    privacyLog?.stop();
  });
  return { app, store };
}

declare module 'fastify' {
  interface FastifyRequest {
    userId: string;
    sessionIssuedAtMs: number;
  }
}
