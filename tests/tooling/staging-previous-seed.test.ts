import { describe, expect, it } from 'vitest';
import type { ReportedCase } from '../../scripts/operations/staging/acceptance-report';
import { previousSeedVerdict } from '../../scripts/operations/staging/previous-seed';

// The upgrade rehearsal's seed run by the candidate's specs against an older previous release: a failure a changed
// screen explains goes on, anything else blocks.

const startMs = Date.parse('2026-10-27T12:57:00.000Z');

function seedCase(
  caseId: string,
  fields: { status: string; errors?: string[]; retry?: number },
): ReportedCase {
  const retry = fields.retry ?? 0;
  return {
    key: `acceptance-results-previous-release-seed-${caseId}-desktop-${String(retry)}`,
    file: 'imports.spec.ts',
    line: 47,
    title: `[${caseId}] 원문 읽기`,
    project: 'desktop',
    retry,
    status: fields.status,
    window: { startMs, endMs: startMs + 5000 },
    traceIds: [],
    createdIds: [],
    phoneModel: undefined,
    errors: fields.errors ?? [],
  };
}

const screenFailure =
  '\u001b[31mError: The import dialog did not register its 3 rows: 금액·날짜·카드사·거래 종류·할부 정보를 확인해 주세요.\u001b[39m\n\n  at imports.spec.ts:62';

describe("the previous release's seed run by the candidate's specs", () => {
  it('passes when every listed case passed', () => {
    expect(
      previousSeedVerdict({
        listedCaseIds: ['W04', 'W09'],
        cases: [seedCase('W04', { status: 'passed' }), seedCase('W09', { status: 'passed' })],
        suiteExitStatus: 0,
      }),
    ).toEqual({ type: 'passed' });
  });

  it('reports a case that failed or timed out on a screen, by its first error line, and goes on', () => {
    expect(
      previousSeedVerdict({
        listedCaseIds: ['W04', 'W09', 'W10'],
        cases: [
          seedCase('W04', { status: 'passed' }),
          seedCase('W09', { status: 'failed', errors: [screenFailure] }),
          seedCase('W10', { status: 'timedOut' }),
        ],
        suiteExitStatus: 1,
      }),
    ).toEqual({
      type: 'screens-differ',
      mismatches: [
        {
          caseId: 'W09',
          status: 'failed',
          firstError:
            'Error: The import dialog did not register its 3 rows: 금액·날짜·카드사·거래 종류·할부 정보를 확인해 주세요.',
        },
        { caseId: 'W10', status: 'timedOut', firstError: 'no error message' },
      ],
    });
  });

  it('blocks on a case whose browser met a 5xx from staging or reached for production', () => {
    const verdict = previousSeedVerdict({
      listedCaseIds: ['W05', 'W25', 'W09'],
      cases: [
        seedCase('W05', {
          status: 'failed',
          errors: ['Error: web app errors\n\n+   "503 from POST /api/groups/1/transactions",'],
        }),
        seedCase('W25', {
          status: 'failed',
          errors: ['Error: web app errors\n\n+   "request to production: GET https://speely.app",'],
        }),
        seedCase('W09', { status: 'failed', errors: [screenFailure] }),
      ],
      suiteExitStatus: 1,
    });
    expect(verdict).toEqual({
      type: 'blocked',
      reasons: [
        '[W05] failed on a 5xx answer from staging',
        '[W25] failed on a request to production',
      ],
    });
  });

  it('does not count a rate-limited answer as a 5xx', () => {
    expect(
      previousSeedVerdict({
        listedCaseIds: ['W05'],
        cases: [
          seedCase('W05', {
            status: 'failed',
            errors: ['Error: web app errors\n\n+   "429 from POST /api/account/deletion-result",'],
          }),
        ],
        suiteExitStatus: 1,
      }).type,
    ).toBe('screens-differ');
  });

  it('blocks when a listed case never ran or did not finish', () => {
    expect(
      previousSeedVerdict({
        listedCaseIds: ['W04', 'W05', 'W06'],
        cases: [seedCase('W04', { status: 'passed' }), seedCase('W05', { status: 'interrupted' })],
        suiteExitStatus: 1,
      }),
    ).toEqual({
      type: 'blocked',
      reasons: ['[W05] did not finish (interrupted)', '[W06] left no result: it never ran'],
    });
  });

  it('blocks a suite that failed although every listed case passed', () => {
    expect(
      previousSeedVerdict({
        listedCaseIds: ['W04'],
        cases: [seedCase('W04', { status: 'passed' })],
        suiteExitStatus: 1,
      }),
    ).toEqual({
      type: 'blocked',
      reasons: ['the suite exited 1 though every listed case passed'],
    });
  });

  it('judges a retried case by its last attempt and ignores cases the list does not name', () => {
    expect(
      previousSeedVerdict({
        listedCaseIds: ['W04'],
        cases: [
          seedCase('W04', { status: 'failed', errors: [screenFailure] }),
          seedCase('W04', { status: 'passed', retry: 1 }),
          seedCase('W30', { status: 'interrupted' }),
        ],
        suiteExitStatus: 0,
      }),
    ).toEqual({ type: 'passed' });
  });
});
