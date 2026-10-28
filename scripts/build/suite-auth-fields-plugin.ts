import type { Plugin } from 'vite';
import { z } from 'zod';

/** The sign-up and sign-in inputs as the product ships them, or without their AutoFill hints. */
export const suiteAuthFieldsSchema = z.enum(['product', 'bare']);

export type SuiteAuthFields = z.infer<typeof suiteAuthFieldsSchema>;

/** Read by vite.config.ts; only the iOS suite's stall experiment sets it. */
export const suiteAuthFieldsVariable = 'SPEELY_SUITE_AUTH_FIELDS';

/** The one build mode a bare variant may ship in: the simulator suite's loopback debug build. */
const bareAuthFieldsMode = 'native-debug';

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

/**
 * Builds the auth form without its autocomplete and email type for the iOS suite's stall
 * experiment. Inert unless the variable says `bare`, and refuses any build but the suite's.
 */
export function suiteAuthFieldsPlugin(setting: string | undefined): Plugin {
  const authFields = suiteAuthFieldsSchema.parse(setting ?? 'product');

  return {
    name: 'speely-suite-auth-fields',
    enforce: 'pre',
    configResolved(config) {
      if (
        authFields === 'bare' &&
        (config.command !== 'build' || config.mode !== bareAuthFieldsMode)
      )
        throw new Error(
          `${suiteAuthFieldsVariable}=bare is for the iOS suite's ${bareAuthFieldsMode} build only`,
        );
    },
    transform(code, id) {
      if (authFields === 'product' || !id.split('?')[0]?.endsWith(authFormModule)) return null;
      return { code: stripAuthFieldHints(code), map: null };
    },
  };
}
