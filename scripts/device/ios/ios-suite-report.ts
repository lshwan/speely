/** The case report a verifier re-reads and the file it writes, as the iOS suite passes them: `<report> <output>`. */
export function suiteReportPaths(argv: readonly string[]): {
  sourceReport: string;
  output: string;
} {
  const [sourceReport, output] = argv.slice(2);
  if (!sourceReport || !output)
    throw new Error(
      'Run by scripts/device/ios/ios-suite.ts: <case report.json> <verification.json>',
    );
  return { sourceReport, output };
}
