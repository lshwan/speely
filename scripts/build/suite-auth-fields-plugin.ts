import type { Plugin } from 'vite';
import { z } from 'zod';

/**
 * The sign-up and sign-in inputs as the product ships them, without their AutoFill hints, or
 * without the hints and with the password as a plain text input.
 */
export const suiteAuthFieldsSchema = z.enum(['product', 'bare', 'bare-text-password']);

export type SuiteAuthFields = z.infer<typeof suiteAuthFieldsSchema>;

/** Read by vite.config.ts; only the iOS suite's stall experiment sets it. */
export const suiteAuthFieldsVariable = 'SPEELY_SUITE_AUTH_FIELDS';

/** The one build a non-product variant may come from: the iOS simulator suite's loopback debug build. */
const bareAuthFieldsMode = 'native-debug';

const bareAuthFieldsPlatform = 'ios';

const loopbackOriginPattern = /^http:\/\/127\.0\.0\.1:\d+$/;

/** The variables native-debug.ts passes to the Vite build that decide whether a bare variant is allowed. */
export type SuiteAuthFieldsEnvironment = Readonly<Record<string, string | undefined>>;

/** Why a non-product variant may not come out of this build, or undefined when it is the iOS suite's. */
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

/** The module that renders the sign-up and sign-in inputs, relative to the project root. */
export const authFormModule = 'app/account/Auth.tsx';

/** `type="password"` stays in `bare`: the suite finds the field as a SecureTextField there. */
const authFieldHints = [
  'autoComplete="nickname"',
  'type="email"',
  'autoComplete="email"',
  "autoComplete={signup ? 'new-password' : 'current-password'}",
] as const;

const authPasswordType = 'type="password"';

const plainTextType = 'type="text"';

function replaceExactlyOnce(source: string, target: string, replacement: string): string {
  const occurrences = source.split(target).length - 1;
  if (occurrences !== 1)
    throw new Error(
      `${authFormModule} has ${String(occurrences)} copies of ${target}; the auth-field variant expects exactly one`,
    );
  return source.replace(target, replacement);
}

/** Removes each hint, refusing a source where any of them is missing or repeated. */
export function stripAuthFieldHints(source: string): string {
  return authFieldHints.reduce((stripped, hint) => replaceExactlyOnce(stripped, hint, ''), source);
}

/** Strips the hints and turns the password into a plain text input, so the form holds no credential field. */
export function plainTextAuthFields(source: string): string {
  return replaceExactlyOnce(stripAuthFieldHints(source), authPasswordType, plainTextType);
}

function transformAuthForm(authFields: SuiteAuthFields, source: string): string {
  switch (authFields) {
    case 'product':
      return source;
    case 'bare':
      return stripAuthFieldHints(source);
    case 'bare-text-password':
      return plainTextAuthFields(source);
    default: {
      const unhandled: never = authFields;
      throw new Error(`Unknown auth-field variant ${String(unhandled)}`);
    }
  }
}

/** The auth-field variant the environment asks for; unset is the product. */
export function readSuiteAuthFields(environment: SuiteAuthFieldsEnvironment): SuiteAuthFields {
  return suiteAuthFieldsSchema.parse(environment[suiteAuthFieldsVariable] ?? 'product');
}

/**
 * Builds the auth form without its autocomplete and email type (and, in `bare-text-password`,
 * without its password type) for the iOS suite's stall experiments. Inert unless the variable
 * names a variant, and refuses any build but the iOS native-debug one pointed at a loopback API,
 * so no phone or release build can carry it.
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
          `${suiteAuthFieldsVariable}=${authFields} is for the iOS suite's loopback ${bareAuthFieldsMode} build only, not ${refusal}`,
        );
    },
    transform(code, id) {
      if (authFields === 'product' || !id.split('?')[0]?.endsWith(`/${authFormModule}`))
        return null;
      return { code: transformAuthForm(authFields, code), map: null };
    },
  };
}
