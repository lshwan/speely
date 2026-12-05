import { parseArgs } from 'node:util';
import { z } from 'zod';
import { defaultAppApiPort } from '../../tests/device/helpers/device-settings';

export type Viewport = { width: number; height: number };

type DetectOutput = 'text' | 'json';

export type DetectPlan = {
  urls: readonly URL[];
  viewports: readonly Viewport[];
  output: DetectOutput;
  storageStatePath: string | undefined;
};

const findingSchema = z.object({
  type: z.string(),
  category: z.string(),
  severity: z.string(),
  advisory: z.boolean(),
  name: z.string(),
  detail: z.string(),
  description: z.string(),
});

const elementFindingsSchema = z.object({
  selector: z.string(),
  tagName: z.string(),
  isPageLevel: z.boolean(),
  findings: z.array(findingSchema),
});

/** What the vendored bundle's `impeccableDetectAsync()` returns for one page. */
export const pageFindingsSchema = z.array(elementFindingsSchema);

type ElementFindings = z.infer<typeof elementFindingsSchema>;

export type PageScan = { url: string; viewport: Viewport; elements: readonly ElementFindings[] };

/** Phone (the viewport Impeccable's critique scans at) and desktop. */
export const defaultViewports: readonly Viewport[] = Object.freeze([
  Object.freeze({ width: 390, height: 844 }),
  Object.freeze({ width: 1440, height: 900 }),
]);

const loopbackHosts: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

const pageProtocols: ReadonlySet<string> = new Set(['http:', 'https:']);

/**
 * Chromium sends everything but the loopback hosts, redirect hops and sockets included, to a
 * proxy on port 1, where nothing listens, so the request fails; `<-loopback>` drops Chromium's
 * wider implicit bypass (`*.localhost`, link-local addresses).
 */
export const offMachineBlockingProxy = Object.freeze({
  server: 'http://127.0.0.1:1',
  bypass: ['<-loopback>', ...loopbackHosts].join(','),
});

const viewportPattern = /^(\d+)x(\d+)$/;

const detectUsage =
  'Usage: npm run design:detect -- <loopback url>... [--viewport <width>x<height>]... [--json] [--storage-state <file>]';

function parsePageUrl(text: string): URL {
  const url = URL.parse(text);
  if (!url || !pageProtocols.has(url.protocol) || !loopbackHosts.has(url.hostname))
    throw new Error(`Scan only local pages (http://127.0.0.1:<port>/...), not ${text}`);
  if (Number(url.port) === defaultAppApiPort)
    throw new Error(
      `Port ${defaultAppApiPort} is the live beta's; scan a temporary server instead`,
    );

  return url;
}

function parseViewport(text: string): Viewport {
  const match = viewportPattern.exec(text);
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (!(width > 0 && height > 0))
    throw new Error(`A viewport is <width>x<height> in CSS pixels, such as 390x844, not ${text}`);

  return { width, height };
}

export function parseDetectArguments(commandArguments: readonly string[]): DetectPlan {
  const { values, positionals } = parseArgs({
    args: [...commandArguments],
    allowPositionals: true,
    options: {
      viewport: { type: 'string', multiple: true },
      json: { type: 'boolean', default: false },
      'storage-state': { type: 'string' },
    },
  });
  if (positionals.length === 0) throw new Error(detectUsage);

  return {
    urls: positionals.map(parsePageUrl),
    viewports: values.viewport?.map(parseViewport) ?? defaultViewports,
    output: values.json ? 'json' : 'text',
    storageStatePath: values['storage-state'],
  };
}

type Finding = z.infer<typeof findingSchema>;

function isAdvisory(finding: Finding): boolean {
  return finding.advisory || finding.severity === 'advisory';
}

function countedFindings(scan: PageScan): number {
  return scan.elements.flatMap(element => element.findings).filter(finding => !isAdvisory(finding))
    .length;
}

/** 2 when any scan has a finding that counts, as Impeccable's own `detect` exits; advisory notes never count. */
export function detectExitCode(scans: readonly PageScan[]): 0 | 2 {
  return scans.some(scan => countedFindings(scan) > 0) ? 2 : 0;
}

function findingLines(scan: PageScan): string[] {
  return scan.elements.flatMap(element =>
    element.findings.map(
      finding =>
        `  ${isAdvisory(finding) ? 'advisory' : finding.severity}  ${finding.type}  ${element.selector}  ${finding.detail}`,
    ),
  );
}

export function detectReport(scans: readonly PageScan[]): string {
  return scans
    .flatMap(scan => {
      const total = scan.elements.flatMap(element => element.findings).length;
      const counted = countedFindings(scan);
      const heading = `${scan.url} at ${scan.viewport.width}x${scan.viewport.height}: ${counted} finding(s), ${total - counted} advisory`;
      return [heading, ...findingLines(scan)];
    })
    .join('\n');
}
