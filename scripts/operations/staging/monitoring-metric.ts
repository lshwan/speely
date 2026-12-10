import { z } from 'zod';
import { GoogleApiAnswerError, retryAfterSeconds } from './google-api-retry';

const monitoringReadTimeoutMs = 30000;

const timeSeriesSchema = z.looseObject({
  timeSeries: z
    .array(
      z.looseObject({
        points: z.array(z.looseObject({ value: z.looseObject({ int64Value: z.string() }) })),
      }),
    )
    .optional(),
});

/** The sum of a counter metric's points in one project since `startTime`, read from Cloud Monitoring. */
export async function countMetricPoints(options: {
  readonly project: string;
  readonly metricType: string;
  readonly startTime: string;
  readonly accessToken: () => Promise<string>;
}): Promise<number> {
  const query = new URLSearchParams({
    filter: `metric.type="${options.metricType}"`,
    'interval.startTime': options.startTime,
    'interval.endTime': new Date().toISOString(),
  });
  const response = await fetch(
    `https://monitoring.googleapis.com/v3/projects/${options.project}/timeSeries?${query.toString()}`,
    {
      // Without it Monitoring charges gcloud's shared OAuth client project, whose quota others exhaust.
      headers: {
        authorization: `Bearer ${await options.accessToken()}`,
        'x-goog-user-project': options.project,
      },
      signal: AbortSignal.timeout(monitoringReadTimeoutMs),
    },
  );
  if (!response.ok)
    throw new GoogleApiAnswerError({
      api: 'Monitoring',
      status: response.status,
      retryAfterSeconds: retryAfterSeconds(response.headers.get('retry-after')),
    });
  const { timeSeries = [] } = timeSeriesSchema.parse(await response.json());
  return timeSeries
    .flatMap(series => series.points)
    .reduce((sum, point) => sum + Number(point.value.int64Value), 0);
}
