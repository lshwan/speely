import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  summarizeIdleStalls,
  writeIdleStallStarts,
} from '../../scripts/device/ios/idle-stall-files';

const stalledLog = [
  '    t =     0.02s Open app.speely.diary',
  '    t =     3.50s Tap TextField (Element at index 0)',
  '    t =     3.55s     Synthesize event',
  '    t =    64.00s App animations complete notification not received, will attempt to continue.',
].join('\n');

const runDirectories: string[] = [];

async function runDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'speely-idle-stalls-'));
  runDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    runDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })),
  );
});

describe('summarizeIdleStalls', () => {
  it('totals the kept stalled attempt with the retry, and skips a case that wrote no records', async () => {
    const run = await runDirectory();
    const stalled = join(run, 'table.stalled-attempt-1');
    await mkdir(stalled);
    await mkdir(join(run, 'table'));
    await writeIdleStallStarts(stalled, stalledLog);
    await writeIdleStallStarts(join(run, 'table'), '    t =     0.02s Open app.speely.diary');

    const summary = await summarizeIdleStalls(run, [
      { name: 'table', stalledAttempts: [{ evidenceDirectory: stalled }] },
      { name: 'csv', stalledAttempts: [] },
    ]);

    expect(summary.launches).toBe(2);
    expect(summary.stallStarts).toMatchObject([
      { attempt: 'table.stalled-attempt-1', kind: 'keyboard-focus', keyboardOpening: 1 },
    ]);
    expect(summary.unreadableAttempts).toEqual([]);
  });

  it('lists a record it cannot read instead of throwing, so the run summary is still written', async () => {
    const run = await runDirectory();
    await mkdir(join(run, 'table'));
    await writeFile(join(run, 'table', 'idle-stalls.json'), '[{"launch": "first"}]');
    await mkdir(join(run, 'csv'));
    await writeIdleStallStarts(join(run, 'csv'), stalledLog);

    const summary = await summarizeIdleStalls(run, [
      { name: 'table', stalledAttempts: [] },
      { name: 'csv', stalledAttempts: [] },
    ]);

    expect(summary.unreadableAttempts).toEqual([{ attempt: 'table', reason: expect.any(String) }]);
    expect(summary.launchesThatStalled).toBe(1);
  });
});
