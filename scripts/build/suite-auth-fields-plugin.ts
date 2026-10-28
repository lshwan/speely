import type { Plugin } from 'vite';
import { z } from 'zod';

/** The sign-up and sign-in inputs as the product ships them, or without their AutoFill hints. */
export const suiteAuthFieldsSchema = z.enum(['product', 'bare']);

export type SuiteAuthFields = z.infer<typeof suiteAuthFieldsSchema>;

/** Read by vite.config.ts; only the iOS suite's stall experiment sets it. */
export const suiteAuthFieldsVariable = 'SPEELY_SUITE_AUTH_FIELDS';

/** The one build a bare variant may come from: the iOS simulator suite's loopback debug build. */
const bareAuthFieldsMode = 'native-debug';

const bareAuthFieldsPlatform = 'ios';

const loopbackOriginPattern = /^http:\/\/127\.0\.0\.1:\d+$/;

/** The variables native-debug.ts passes to the Vite build that decide whether a bare variant is allowed. */
export type SuiteAuthFieldsEnvironment = Readonly<Record<string, string | undefined>>;

/** Why a bare variant may not come out of this build, or undefined when it is the iOS suite's. */
function bareBuildRefusal(options: {
  command: string;
  mode: string;
  environment: SuiteAuthFieldsEnvironment;
}): string | undefined {
  const { command, mode, environment } = options;
  if (command !== 'build' || mode !== bareAuthFieldsMode) return `a ${command} in mode ${mode}`;
  const platform = environment.SPEELY_NATIVE_PLATFORM;
  if (platform !== bareAuthFieldsPlatform) return `a build for platform ${platform ?? 'all'}`;
  const origin = environment.VITE_API_ORIGIN ?? '';
  if (!loopbackOriginPattern.test(origin)) return `a build for API origin ${origin || 'unset'}`;
  return undefined;
}

const authFormModule = '/app/App.tsx';

/** `type="password"` stays: the suite finds the field as a SecureTextField. */
const authFieldHints = [
  'autoComplete="nickname"',
  'type="email"',
  'autoComplete="email"',
  "autoComplete={signup ? 'new-password' : 'current-password'}",
] as const;

/** Removes each hint, refusing a source where any of them is missing or repeated. */
export function stripAuthFieldHints(source: string): string {
  return authFieldHints.reduce((stripped, hint) => {
    const occurrences = stripped.split(hint).length - 1;
    if (occurrences !== 1)
      throw new Error(
        `${authFormModule} has ${String(occurrences)} copies of ${hint}; the bare auth-field variant expects exactly one`,
      );
    return stripped.replace(hint, '');
  }, source);
}

/** The auth-field variant the environment asks for; unset is the product. */
export function readSuiteAuthFields(environment: SuiteAuthFieldsEnvironment): SuiteAuthFields {
  return suiteAuthFieldsSchema.parse(environment[suiteAuthFieldsVariable] ?? 'product');
}

/**
 * Builds the auth form without its autocomplete and email type for the iOS suite's stall
 * experiment. Inert unless the variable says `bare`, and refuses any build but the iOS
 * native-debug one pointed at a loopback API, so no phone or release build can carry it.
 */
export function suiteAuthFieldsPlugin(environment: SuiteAuthFieldsEnvironment): Plugin {
  const authFields = readSuiteAuthFields(environment);

  return {
    name: 'speely-suite-auth-fields',
    enforce: 'pre',
    configResolved(config) {
      if (authFields === 'product') return;
      const refusal = bareBuildRefusal({ command: config.command, mode: config.mode, environment });
      if (refusal)
        throw new Error(
          `${suiteAuthFieldsVariable}=bare is for the iOS suite's loopback ${bareAuthFieldsMode} build only, not ${refusal}`,
        );
    },
    transform(code, id) {
      if (authFields === 'product' || !id.split('?')[0]?.endsWith(authFormModule)) return null;
      return { code: stripAuthFieldHints(code), map: null };
    },
  };
}
