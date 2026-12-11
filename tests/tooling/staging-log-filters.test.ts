import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  productionWatchFilter,
  stagingWatchFilter,
} from '../../scripts/device/exploratory/log-oracles';
import {
  describeLogSource,
  logReadArguments,
} from '../../scripts/operations/staging/cloud-logging';
import {
  allOf,
  anyOf,
  loggedSince,
  negated,
  tracedAs,
} from '../../scripts/operations/staging/cloud-logging-filter';
import {
  parsePlannedOutages,
  serverErrorResponseFilter,
} from '../../scripts/operations/staging/server-error-responses';
import {
  categorizationEntriesFilter,
  categorizationReads,
  categorizationRequestsFilter,
  excludedGuestAgentErrorsFilter,
  rejectedRecordsFilter,
  serverLinesFilter,
  tracedRecordsFilter,
  unexpectedErrorsFilter,
} from '../../scripts/operations/staging/staging-log-filters';
import { filterSyntaxError } from './cloud-logging-filter-syntax';

// The staging run on dev a801a63: its start and the planned outages its steps recorded, the last two overlapping.
const runStartedAt = '2026-12-10T13:15:39Z';
const runOutages = parsePlannedOutages(
  [
    '2026-12-10T13:15:39Z 2026-12-10T13:22:37Z',
    '2026-12-10T14:14:56Z 2026-12-10T14:15:22Z',
    '2026-12-10T15:31:35Z 2026-12-10T15:32:57Z',
    '2026-12-10T15:33:07Z 2026-12-10T15:35:35Z',
    '2026-12-10T15:36:02Z 2026-12-10T15:36:02Z',
    '2026-12-10T15:36:03Z 2026-12-10T15:36:25Z',
  ].join('\n'),
);

const scope = { project: 'speely-staging', since: runStartedAt };

const traceId = '0af7651916cd43dd8448eb211c80319c';

describe('the Cloud Logging filter syntax check', () => {
  it('refuses the 5xx filter Cloud Logging rejected on dev a801a63', async () => {
    const command = await readFile(
      new URL('fixtures/staging-logs-filter-a801a63.txt', import.meta.url),
      'utf8',
    );
    expect(filterSyntaxError(command)).toBe("an operand was expected, found 'OR'");
  });

  it.each([
    ['a AND', 'an operand was expected, found the end'],
    ['(a AND b', "')' was expected, found the end"],
    ['a AND b)', "unexpected ')'"],
    ['( AND a)', "an operand was expected, found 'AND'"],
    ['a AND ()', "an operand was expected, found ')'"],
    ['', 'an operand was expected, found the end'],
    ['a="b', 'unterminated string at column 3'],
  ])('refuses %j', (filter, error) => {
    expect(filterSyntaxError(filter)).toBe(error);
  });

  it('accepts quoted parentheses and operators, NOT, and implicit AND', () => {
    expect(filterSyntaxError('a:"(x AND" NOT (b OR c) d')).toBeUndefined();
  });
});

describe('the staging 5xx filter', () => {
  it.each([
    ['no planned outages', []],
    ['one planned outage', runOutages.slice(0, 1)],
    ['the run’s overlapping planned outages', runOutages],
    ['a hundred planned outages', Array.from({ length: 100 }, () => runOutages).flat()],
  ])('parses with %s', (_name, outages) => {
    expect(filterSyntaxError(serverErrorResponseFilter(runStartedAt, outages))).toBeUndefined();
  });

  it('keeps both sources and every planned outage, the outages on the load balancer’s side only', () => {
    const filter = serverErrorResponseFilter(runStartedAt, runOutages);
    const serverSide =
      '(jsonPayload.runtime.instance:*) AND (jsonPayload.event="http.request") AND (jsonPayload.status>=500)';
    expect(filter).toBe(
      `(timestamp>="${runStartedAt}") AND (((resource.type="http_load_balancer") AND (httpRequest.status>=500)${[
        ['13:14:39', '13:23:37'],
        ['14:13:56', '14:16:22'],
        ['15:30:35', '15:33:57'],
        ['15:32:07', '15:36:35'],
        ['15:35:02', '15:37:02'],
        ['15:35:03', '15:37:25'],
      ]
        .map(
          ([from, to]) =>
            ` AND (NOT ((timestamp>="2026-12-10T${from}.000Z") AND (timestamp<="2026-12-10T${to}.000Z")))`,
        )
        .join('')}) OR (${serverSide}))`,
    );
    expect(serverErrorResponseFilter(runStartedAt, [])).toBe(
      `(timestamp>="${runStartedAt}") AND (((resource.type="http_load_balancer") AND (httpRequest.status>=500)) OR (${serverSide}))`,
    );
  });

  it('refuses a run start that is not a timestamp, rather than quote it into the filter', () => {
    expect(() => serverErrorResponseFilter('" OR true', runOutages)).toThrow();
  });
});

describe('the other filters of the staging logs step and the blind session', () => {
  it.each([
    ['server lines without a severity', serverLinesFilter(scope, 'DEFAULT')],
    ['server lines at INFO', serverLinesFilter(scope, 'INFO')],
    ['load balancer by trace', tracedRecordsFilter(scope, { source: 'load-balancer', traceId })],
    ['server by trace', tracedRecordsFilter(scope, { source: 'server', traceId })],
    ['log.rejected', rejectedRecordsFilter(scope)],
    ['unexpected ERROR records', unexpectedErrorsFilter(scope)],
    ['excluded guest agent ERROR records', excludedGuestAgentErrorsFilter(scope)],
    ['categorization entries', categorizationEntriesFilter(scope)],
    ['categorization requests', categorizationRequestsFilter(scope)],
    ['the blind session’s staging watch', stagingWatchFilter('2026-12-10T15:40:00.000Z')],
    [
      'the blind session’s production watch',
      productionWatchFilter({ sinceIso: '2026-12-10T15:40:00.000Z', phoneModel: 'SM-F971N' }),
    ],
  ])('%s parses', (_name, filter) => {
    expect(filterSyntaxError(filter)).toBeUndefined();
  });

  const guestAgentCancelled = `(logName="projects/${scope.project}/logs/GCEGuestAgent") AND (jsonPayload.message="Error watching metadata: context canceled")`;

  it("keeps the metric probe and only the guest agent's cancelled metadata watch out of the unexpected ERROR records", () => {
    expect(unexpectedErrorsFilter(scope)).toBe(
      `(severity>=ERROR) AND (NOT (jsonPayload.event="staging.metric_probe")) AND (NOT (${guestAgentCancelled})) AND (timestamp>="${runStartedAt}")`,
    );
  });

  it('counts the guest agent lines it leaves out with the same clause', () => {
    expect(excludedGuestAgentErrorsFilter(scope)).toBe(
      `(severity>=ERROR) AND (${guestAgentCancelled}) AND (timestamp>="${runStartedAt}")`,
    );
  });

  it('refuses a trace id that is not the server’s 32 hex digits', () => {
    expect(() =>
      tracedRecordsFilter(scope, { source: 'server', traceId: `${traceId}" OR "` }),
    ).toThrow('32 hex digits');
  });
});

describe('where the categorization check reads', () => {
  const reads = categorizationReads(scope, 'asia-northeast3');

  it('reads _Default through its own view, since a project-scope read also returns the categorization bucket', () => {
    expect(logReadArguments(reads.defaultBucket).slice(3)).toEqual([
      '--project=speely-staging',
      '--limit=1',
      '--format=json',
      '--bucket=_Default',
      '--location=global',
      '--view=_AllLogs',
    ]);
    expect(describeLogSource(reads.defaultBucket)).toBe('_Default bucket (global, _AllLogs view)');
  });

  it('reads its own bucket in the run’s region, with the same filter', () => {
    expect(logReadArguments(reads.ownBucket).slice(6)).toEqual([
      '--bucket=jev-categorization',
      '--location=asia-northeast3',
      '--view=_AllLogs',
    ]);
    expect(describeLogSource(reads.ownBucket)).toBe(
      'jev-categorization bucket (asia-northeast3, _AllLogs view)',
    );
    expect(reads.ownBucket.filter).toBe(reads.defaultBucket.filter);
  });

  it('names a read without a bucket as the project scope', () => {
    expect(describeLogSource({ project: 'speely-staging', filter: 'a', limit: 1 })).toBe(
      'project scope',
    );
  });
});

describe('the filter builder', () => {
  it('parenthesises every operand, since Cloud Logging binds OR tighter than AND', () => {
    expect(allOf(['a', anyOf(['b', 'c'])])).toBe('(a) AND ((b) OR (c))');
    expect(negated(anyOf(['a', 'b']))).toBe('NOT ((a) OR (b))');
  });

  it('refuses an empty list or an empty clause rather than widen or narrow the filter', () => {
    expect(() => allOf([])).toThrow('at least one clause');
    expect(() => anyOf([])).toThrow('at least one clause');
    expect(() => allOf(['a', ' '])).toThrow('empty clause');
    expect(() => negated('')).toThrow('empty clause');
  });

  it('quotes only well-formed timestamps and trace ids', () => {
    expect(loggedSince('2026-12-10T13:15:39.000Z')).toBe('timestamp>="2026-12-10T13:15:39.000Z"');
    expect(() => loggedSince('yesterday')).toThrow();
    expect(tracedAs(traceId)).toBe(`trace:"${traceId}"`);
  });
});
