import {budgetedMail,mailDailyLimit} from './mail/mail-budget';
import {transactionalMail} from './mail/transactional-mail';
import {registerStaticWeb} from './static-web';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {registerModelDownloads,modelMonthlyLimit,modelUserMonthlyLimit} from './model/model-downloads';
import { createApp } from './app';
import {appLinkConfig} from './app-links/app-link-config';
import { Store } from './store';
import { LocalServerModel } from './model/model';

const provider=transactionalMail(process.env);

const mailLimit=mailDailyLimit(process.env.SPEELY_MAIL_DAILY_LIMIT);

mkdirSync('.data', { recursive: true, mode: 0o700 });

const store = new Store(process.env.SPEELY_DB ?? '.data/speely.sqlite');

const production = process.env.NODE_ENV === 'production';

const privacyLogDirectory = process.env.SPEELY_PRIVACY_LOG_DIRECTORY ?? (production ? undefined : '.data/privacy-log');

const mail=provider?budgetedMail(store,provider,mailLimit):undefined;

// Fixed text and the error code only: entries stay queued in privacy_log_outbox and are retried hourly.
function reportPrivacyLogFailure(error: unknown) {
  const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown';
  console.error(`Privacy log delivery failed (${code}); undelivered entries stay queued for the next attempt.`);
}

const { app } = await createApp({
  store,
  verificationMail:mail,
  recoveryMail:mail,
  production,
  privacyLog: privacyLogDirectory ? { directory: resolve(privacyLogDirectory), onFailure: reportPrivacyLogFailure } : undefined,
  model: process.env.SPEELY_SERVER_MODEL ? new LocalServerModel(resolve(process.env.SPEELY_SERVER_MODEL)) : undefined,
  origins: process.env.SPEELY_ORIGINS?.split(','),
  trustProxy: process.env.SPEELY_TRUST_PROXY,
  appLinks: appLinkConfig(process.env)
});

// Checked after createApp, so a quarantined restore still reports the quarantine first.
if (!privacyLogDirectory) throw new Error('Production needs SPEELY_PRIVACY_LOG_DIRECTORY: account deletions and consent withdrawals must be logged outside the ledger file.');

await registerModelDownloads(app,store,{
  root:'.models',
  monthlyBytes:modelMonthlyLimit(process.env.SPEELY_MODEL_MONTHLY_BYTES),
  userMonthlyBytes:modelUserMonthlyLimit(process.env.SPEELY_MODEL_USER_MONTHLY_BYTES)
});

// Explicit local harness diagnostics: route templates and status only, never
// cookies, headers, query strings, bodies, or financial records.
if(process.send&&process.env.SPEELY_TRACE_HTTP==='1'&&process.env.NODE_ENV!=='production'){
  app.addHook('onRequest',async request=>{
    process.send?.({
      type:'http-trace',
      stage:'request',
      id:request.id,
      method:request.method,
      route:request.routeOptions.url??'unmatched'
    });
  });

  app.addHook('onResponse',async(request,reply)=>{
    process.send?.({
      type:'http-trace',
      stage:'response',
      id:request.id,
      method:request.method,
      route:request.routeOptions.url??'unmatched',
      status:reply.statusCode
    });
  });
}

if(process.env.SPEELY_WEB_ROOT)await registerStaticWeb(app,process.env.SPEELY_WEB_ROOT);

const address = await app.listen({ port: Number(process.env.PORT ?? 8787), host: '127.0.0.1' });

console.log(`Speely API: ${address}`);

process.send?.({type:'ready',address});

for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, async () => {
    await app.close();
    store.close();
    process.exit(0);
  });
