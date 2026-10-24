import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { writeFile } from 'node:fs/promises';
import { stallSummaryFileVariable } from './ios-settings';
import {
  describeStallRetries,
  isWithinStallBound,
  tallyStallRetries,
  type FinishedCase,
} from './ios-stall-retries';

/** Prints how many cases retried a stall, writes it for the staging run's last line, and fails past the bound. */
export default class StallRetryReporter implements Reporter {
  private readonly finishedCases = new Map<string, FinishedCase>();

  onTestEnd(test: Pick<TestCase, 'id' | 'title'>, result: Pick<TestResult, 'annotations'>): void {
    this.finishedCases.set(test.id, { title: test.title, annotations: result.annotations });
  }

  async onEnd(
    result: Pick<FullResult, 'status'>,
  ): Promise<{ status?: FullResult['status'] } | undefined> {
    const tally = tallyStallRetries([...this.finishedCases.values()]);
    const summary = describeStallRetries(tally);
    process.stdout.write(`${summary}\n`);
    const summaryFile = process.env[stallSummaryFileVariable];
    if (summaryFile) await writeFile(summaryFile, `${summary}\n`);
    if (isWithinStallBound(tally)) return undefined;
    process.stdout.write(
      'Too many iOS cases stalled for this run to pass; investigate the app or simulator.\n',
    );
    return result.status === 'passed' ? { status: 'failed' } : undefined;
  }
}
