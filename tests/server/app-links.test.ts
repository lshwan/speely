import { expect, it } from 'vitest';
import { createApp } from '../../server/app';
import { appLinkConfig } from '../../server/app-links/app-link-config';
import { openTestStore } from './test-store';

const debugFingerprint = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join(
  ':',
);

async function withApp(
  env: Record<string, string>,
  check: (app: Awaited<ReturnType<typeof createApp>>['app']) => Promise<void>,
) {
  const server = await createApp({ store: await openTestStore(), appLinks: appLinkConfig(env) });

  try {
    await check(server.app);
  } finally {
    await server.app.close();
    await server.store.close();
  }
}

it('serves Android asset links for every configured signing certificate without a session', async () => {
  const releaseFingerprint = 'AA:'.repeat(31) + 'AA';

  await withApp(
    { SPEELY_ANDROID_CERT_FINGERPRINTS: `${debugFingerprint}, ${releaseFingerprint}` },
    async app => {
      const response = await app.inject('/.well-known/assetlinks.json');

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/^application\/json/);

      expect(response.json()).toEqual([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'app.speely.diary',
            sha256_cert_fingerprints: [debugFingerprint.toUpperCase(), releaseFingerprint],
          },
        },
      ]);

      expect((await app.inject('/.well-known/apple-app-site-association')).statusCode).toBe(404);
    },
  );
});

it('serves the Apple association for the mail link fragments only when an app ID is configured', async () => {
  await withApp({ SPEELY_IOS_APP_IDS: 'ABCDE12345.app.speely.diary' }, async app => {
    const response = await app.inject('/.well-known/apple-app-site-association');

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^application\/json/);

    expect(response.json()).toEqual({
      applinks: {
        details: [
          {
            appIDs: ['ABCDE12345.app.speely.diary'],
            components: [
              { '/': '/', '#': 'verify=*' },
              { '/': '/', '#': 'recover=*' },
            ],
          },
        ],
      },
    });

    expect((await app.inject('/.well-known/assetlinks.json')).statusCode).toBe(404);
  });
});

it('serves no association files by default and rejects malformed settings at start-up', async () => {
  await withApp({}, async app => {
    expect((await app.inject('/.well-known/assetlinks.json')).statusCode).toBe(404);
    expect((await app.inject('/.well-known/apple-app-site-association')).statusCode).toBe(404);
  });

  expect(() => appLinkConfig({ SPEELY_ANDROID_CERT_FINGERPRINTS: 'AB:CD' })).toThrow(
    /SPEELY_ANDROID_CERT_FINGERPRINTS/,
  );
  expect(() => appLinkConfig({ SPEELY_IOS_APP_IDS: 'ABCDE12345.com.example.other' })).toThrow(
    /SPEELY_IOS_APP_IDS/,
  );
  expect(appLinkConfig({ SPEELY_ANDROID_CERT_FINGERPRINTS: ' , ' })).toEqual({
    androidCertificateFingerprints: [],
    iosAppIds: [],
  });
});
