import { describe, expect, it } from 'vitest';
import {
  defaultViewports,
  detectExitCode,
  detectReport,
  pageFindingsSchema,
  parseDetectArguments,
  type PageScan,
} from '../../scripts/review/impeccable-detector';
import { defaultAppApiPort } from '../device/helpers/device-settings';

type FindingSketch = { type: string; advisory: boolean; severity?: string };

function scanWith(findings: readonly FindingSketch[]): PageScan {
  return {
    url: 'http://127.0.0.1:5199/',
    viewport: { width: 390, height: 844 },
    elements: [
      {
        selector: 'p.notice',
        tagName: 'p',
        isPageLevel: false,
        findings: findings.map(({ type, advisory, severity = 'warning' }) => ({
          type,
          advisory,
          category: 'quality',
          severity,
          name: type,
          detail: `${type} detail`,
          description: `${type} description`,
        })),
      },
    ],
  };
}

describe('parseDetectArguments', () => {
  it('scans each local page at phone and desktop size in text by default', () => {
    const plan = parseDetectArguments(['http://127.0.0.1:5199/']);

    expect(plan.urls.map(url => url.href)).toEqual(['http://127.0.0.1:5199/']);
    expect(plan.viewports).toEqual(defaultViewports);
    expect(plan.output).toBe('text');
    expect(plan.storageStatePath).toBeUndefined();
  });

  it('takes repeated viewports, JSON output and a signed-in storage state', () => {
    const plan = parseDetectArguments([
      'http://localhost:5199/',
      '--viewport',
      '1024x768',
      '--viewport',
      '360x740',
      '--json',
      '--storage-state',
      'reports/impeccable/session.json',
    ]);

    expect(plan.viewports).toEqual([
      { width: 1024, height: 768 },
      { width: 360, height: 740 },
    ]);
    expect(plan.output).toBe('json');
    expect(plan.storageStatePath).toBe('reports/impeccable/session.json');
  });

  it('refuses pages off this machine and the live beta port', () => {
    expect(() => parseDetectArguments(['https://example.com/'])).toThrow(/only local pages/);
    expect(() => parseDetectArguments(['file:///tmp/page.html'])).toThrow(/only local pages/);
    expect(() => parseDetectArguments([`http://127.0.0.1:${defaultAppApiPort}/`])).toThrow(
      /live beta/,
    );
  });

  it('refuses a missing page and a malformed viewport', () => {
    expect(() => parseDetectArguments([])).toThrow(/Usage/);
    expect(() =>
      parseDetectArguments(['http://127.0.0.1:5199/', '--viewport', '390by844']),
    ).toThrow(/width>x<height/);
    expect(() => parseDetectArguments(['http://127.0.0.1:5199/', '--viewport', '0x844'])).toThrow(
      /width>x<height/,
    );
  });
});

describe('detect results', () => {
  it('reads the bundle output and drops fields the report does not use', () => {
    const elements = pageFindingsSchema.parse([
      {
        selector: 'h1',
        tagName: 'h1',
        isPageLevel: false,
        isHidden: false,
        rect: { x: 0, y: 0, width: 10, height: 10 },
        findings: [
          {
            type: 'gradient-text',
            category: 'slop',
            severity: 'warning',
            advisory: false,
            name: 'Gradient text',
            detail: 'background-clip: text + gradient',
            description: 'Use solid colors for text.',
            ignoreValue: '',
          },
        ],
      },
    ]);

    expect(elements[0]).not.toHaveProperty('rect');
    expect(elements[0].findings[0]).not.toHaveProperty('ignoreValue');
  });

  it('exits 2 on a counted finding and 0 when only advisory notes remain', () => {
    expect(detectExitCode([scanWith([{ type: 'tiny-text', advisory: false }])])).toBe(2);
    expect(detectExitCode([scanWith([{ type: 'copyright', advisory: true }])])).toBe(0);
    expect(
      detectExitCode([scanWith([{ type: 'terms', advisory: false, severity: 'advisory' }])]),
    ).toBe(0);
    expect(detectExitCode([scanWith([])])).toBe(0);
  });

  it('reports each page and viewport with its counted and advisory findings', () => {
    const report = detectReport([
      scanWith([
        { type: 'tiny-text', advisory: false },
        { type: 'copyright', advisory: true },
      ]),
    ]);

    expect(report.split('\n')).toEqual([
      'http://127.0.0.1:5199/ at 390x844: 1 finding(s), 1 advisory',
      '  warning  tiny-text  p.notice  tiny-text detail',
      '  advisory  copyright  p.notice  copyright detail',
    ]);
  });
});
