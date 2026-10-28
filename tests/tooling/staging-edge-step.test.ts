import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Runs the edge step of infra/scripts/staging/steps.sh under /bin/bash with dig, curl and the staging
// outputs stubbed as shell functions, so nothing reaches the load balancer or DNS.

const stagingScripts = resolve(__dirname, '../../infra/scripts/staging');

type ShellOutcome = { readonly status: number | null; readonly output: string };

function runEdgeStep(redirectAnswer: string): ShellOutcome {
  const script = [
    'set -euo pipefail',
    'exec 2>&1',
    `source "${stagingScripts}/common.sh"`,
    `source "${stagingScripts}/steps.sh"`,
    'staging_domain=staging.speely.app',
    'staging_output() { echo 203.0.113.7; }',
    'dig() { echo 203.0.113.7; }',
    'staging_certificate_active() { :; }',
    'staging_health_answers() { :; }',
    `redirect_answer='${redirectAnswer}'`,
    'curl() {',
    '  case "$*" in',
    '    *http://staging.speely.app/api/health*) printf %s "$redirect_answer" ;;',
    '    *speely-sw.js*) printf "HTTP/2 200\\r\\ncontent-type: text/javascript\\r\\n" ;;',
    '    *-D*) printf "%s\\r\\n" "HTTP/2 200" "strict-transport-security: max-age=63072000" "content-security-policy: default-src \'self\'; frame-ancestors \'none\'" "x-content-type-options: nosniff" "referrer-policy: no-referrer" ;;',
    '    *) echo \'<div id="root"></div>\' ;;',
    '  esac',
    '}',
    'step_edge',
  ].join('\n');
  const outcome = spawnSync('/bin/bash', ['-c', script], { encoding: 'utf8' });
  return { status: outcome.status, output: outcome.stdout + outcome.stderr };
}

describe('staging edge step', () => {
  it.each([
    ['without the default port', '301 https://staging.speely.app/api/health'],
    [
      'with the default port written out, as the load balancer does',
      '301 https://staging.speely.app:443/api/health',
    ],
  ])('accepts a 301 to the HTTPS origin %s', (_case, redirectAnswer) => {
    const { status, output } = runEdgeStep(redirectAnswer);
    expect(output).toContain(
      'edge: HTTPS, redirect, headers, web app, service worker and health passed',
    );
    expect(status).toBe(0);
  });

  it.each([
    ['another status', '302 https://staging.speely.app/api/health'],
    ['a plain HTTP target', '301 http://staging.speely.app/api/health'],
    ['another host', '301 https://staging.speely.app.example/api/health'],
    ['a non-default port', '301 https://staging.speely.app:8443/api/health'],
    ['another path', '301 https://staging.speely.app:443/'],
    ['no redirect at all', '200 '],
  ])('fails on %s', (_case, redirectAnswer) => {
    const { status, output } = runEdgeStep(redirectAnswer);
    expect(output).toContain(
      `staging: HTTP should redirect to HTTPS with 301, got: ${redirectAnswer}`,
    );
    expect(output).not.toContain('edge: HTTPS, redirect');
    expect(status).toBe(1);
  });
});
