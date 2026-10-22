export type RequestOutcome = { type: 'response'; status: number } | { type: 'network-error' };

export type RequestSample = {
  route: string;
  stage: number;
  durationMs: number;
  outcome: RequestOutcome;
};

export type RouteSummary = {
  route: string;
  requests: number;
  throughputPerSecond: number;
  errorRate: number;
  rateLimited: number;
  serverErrors: number;
  networkErrors: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
};

export type StageSummary = {
  stage: number;
  users: number;
  durationSeconds: number;
  routes: RouteSummary[];
};

/** A stage counts as degraded past either threshold on any route. */
export const degradedErrorRate = 0.01;

export const degradedP95Ms = 1000;

export type SampleRecorder = {
  beginStage: (stage: number) => void;
  currentStage: () => number;
  record: (sample: Omit<RequestSample, 'stage'>) => void;
  samples: () => ReadonlyArray<RequestSample>;
};

/** Samples are tagged with the stage that was running when they finished. */
export function createSampleRecorder(): SampleRecorder {
  const recorded: RequestSample[] = [];
  let currentStage = 0;

  return {
    beginStage: stage => {
      currentStage = stage;
    },
    currentStage: () => currentStage,
    record: sample => {
      recorded.push({ ...sample, stage: currentStage });
    },
    samples: () => recorded,
  };
}

/** Nearest-rank percentile of durations already sorted ascending; 0 for no samples. */
export function percentile(sortedDurationsMs: ReadonlyArray<number>, fraction: number): number {
  if (sortedDurationsMs.length === 0) return 0;
  const rank = Math.ceil(fraction * sortedDurationsMs.length);
  return sortedDurationsMs[Math.min(Math.max(rank, 1), sortedDurationsMs.length) - 1] ?? 0;
}

function isError(outcome: RequestOutcome): boolean {
  return outcome.type === 'network-error' || outcome.status >= 400;
}

function hasStatus(outcome: RequestOutcome, matches: (status: number) => boolean): boolean {
  return outcome.type === 'response' && matches(outcome.status);
}

function roundMs(durationMs: number): number {
  return Math.round(durationMs * 10) / 10;
}

function summarizeRoute(
  route: string,
  samples: ReadonlyArray<RequestSample>,
  durationSeconds: number,
): RouteSummary {
  const durations = samples.map(sample => sample.durationMs).sort((left, right) => left - right);
  const outcomes = samples.map(sample => sample.outcome);

  return {
    route,
    requests: samples.length,
    throughputPerSecond: Math.round((samples.length / durationSeconds) * 100) / 100,
    errorRate: outcomes.filter(isError).length / samples.length,
    rateLimited: outcomes.filter(outcome => hasStatus(outcome, status => status === 429)).length,
    serverErrors: outcomes.filter(outcome => hasStatus(outcome, status => status >= 500)).length,
    networkErrors: outcomes.filter(outcome => outcome.type === 'network-error').length,
    p50Ms: roundMs(percentile(durations, 0.5)),
    p95Ms: roundMs(percentile(durations, 0.95)),
    p99Ms: roundMs(percentile(durations, 0.99)),
    maxMs: roundMs(durations.at(-1) ?? 0),
  };
}

export function summarizeStage(
  samples: ReadonlyArray<RequestSample>,
  stage: { stage: number; users: number; durationSeconds: number },
): StageSummary {
  const stageSamples = samples.filter(sample => sample.stage === stage.stage);
  const routeNames = [...new Set(stageSamples.map(sample => sample.route))];
  const routes = routeNames
    .map(route =>
      summarizeRoute(
        route,
        stageSamples.filter(sample => sample.route === route),
        stage.durationSeconds,
      ),
    )
    .sort((left, right) => left.route.localeCompare(right.route));

  return { ...stage, routes };
}

/** The first stage whose error rate or p95 crossed the thresholds, or undefined when every stage held. */
export function firstDegradedStage(stages: ReadonlyArray<StageSummary>): number | undefined {
  return stages.find(stage =>
    stage.routes.some(route => route.errorRate > degradedErrorRate || route.p95Ms > degradedP95Ms),
  )?.stage;
}
