import type { FastifyInstance } from 'fastify';
import { appBundleId, type AppLinkConfig } from './app-link-config';

// Mail links are https://<origin>/#verify=… and /#recover=…; Android cannot match the fragment, iOS can.
const mailLinkComponents = [
  { '/': '/', '#': 'verify=*' },
  { '/': '/', '#': 'recover=*' },
];

/** Association files that let the installed app open verification and recovery mail links. */
export function registerAppLinkRoutes(app: FastifyInstance, config: AppLinkConfig): void {
  if (config.androidCertificateFingerprints.length > 0)
    app.get('/.well-known/assetlinks.json', async () => [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: appBundleId,
          sha256_cert_fingerprints: config.androidCertificateFingerprints,
        },
      },
    ]);

  if (config.iosAppIds.length > 0)
    app.get('/.well-known/apple-app-site-association', async (_request, reply) => {
      reply.type('application/json');
      return {
        applinks: { details: [{ appIDs: config.iosAppIds, components: mailLinkComponents }] },
      };
    });
}
