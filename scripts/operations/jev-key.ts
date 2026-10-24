/** The non-production Typesafe key a harness hands its server; a run without one stops here, never on a fake Jev. */
export function requireJevKey(
  environment: Readonly<Record<string, string | undefined>>,
  runName: string,
): string {
  const key = environment.TYPESAFE_API_KEY;
  if (!key)
    throw new Error(
      `${runName} runs against the real Jev: set TYPESAFE_API_KEY to a non-production (staging or dev) Typesafe key`,
    );
  return key;
}
