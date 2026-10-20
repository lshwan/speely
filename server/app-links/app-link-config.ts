import { z } from 'zod';

export const appBundleId = 'app.speely.diary';

const certificateFingerprintSchema = z.string().regex(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);

const appleTeamIdPattern = /^[A-Z0-9]{10}$/;

const iosAppIdSchema = z.string().refine(appId => {
  const [teamId, ...bundleParts] = appId.split('.');
  return appleTeamIdPattern.test(teamId) && bundleParts.join('.') === appBundleId;
});

export type AppLinkConfig = {
  androidCertificateFingerprints: readonly string[];
  iosAppIds: readonly string[];
};

function listSetting(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map(entry => entry.trim())
    .filter(entry => entry !== '');
}

type ListSetting = { name: string; schema: z.ZodString; example: string };

const androidFingerprintSetting: ListSetting = {
  name: 'SPEELY_ANDROID_CERT_FINGERPRINTS',
  schema: certificateFingerprintSchema,
  example: 'AB:CD:… (32 colon-separated SHA-256 bytes)',
};

const iosAppIdSetting: ListSetting = {
  name: 'SPEELY_IOS_APP_IDS',
  schema: iosAppIdSchema,
  example: `TEAMID1234.${appBundleId}`,
};

function parseList(setting: ListSetting, value: string | undefined): string[] {
  return listSetting(value).map(entry => {
    const parsed = setting.schema.safeParse(entry);
    if (!parsed.success)
      throw new Error(`${setting.name} must be a comma-separated list like ${setting.example}.`);
    return parsed.data;
  });
}

/** Signing certificates and Apple app IDs allowed to open mail links; an empty list serves no association file. */
export function appLinkConfig(env: Record<string, string | undefined>): AppLinkConfig {
  return {
    androidCertificateFingerprints: parseList(
      androidFingerprintSetting,
      env.SPEELY_ANDROID_CERT_FINGERPRINTS?.toUpperCase(),
    ),
    iosAppIds: parseList(iosAppIdSetting, env.SPEELY_IOS_APP_IDS),
  };
}
