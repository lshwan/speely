import { setTimeout as delay } from 'node:timers/promises';
import { speelyPackage } from '../../../scripts/device/android/physical-device';
import type { DeviceAdb } from './adb';

/** The highest memory the app process reached while sampled, in kilobytes as dumpsys reports them. */
export type AppMemoryPeak = {
  peakPssKb: number;
  peakRssKb: number | undefined;
  samples: number;
};

type AppMemorySampler = { stop: () => Promise<AppMemoryPeak> };

const memorySampleIntervalMs = 1000;

type MemorySample = { pssKb: number; rssKb: number | undefined };

/** Parse `dumpsys meminfo <package>`; undefined while the process is not running. */
export function parseMemoryInfo(output: string): MemorySample | undefined {
  const pss = /TOTAL PSS:\s+(\d+)/.exec(output) ?? /^\s*TOTAL\s+(\d+)/m.exec(output);
  if (!pss) return undefined;
  const rss = /TOTAL RSS:\s+(\d+)/.exec(output);
  return { pssKb: Number(pss[1]), rssKb: rss ? Number(rss[1]) : undefined };
}

async function sampleAppMemory(adb: DeviceAdb): Promise<MemorySample | undefined> {
  const { stdout } = await adb.run('shell', 'dumpsys', 'meminfo', speelyPackage);
  return parseMemoryInfo(stdout);
}

/** Poll the app's memory until stopped; the model's native allocations count, since they live in the app process. */
function startAppMemorySampler(adb: DeviceAdb): AppMemorySampler {
  const state = { running: true };
  const peak: AppMemoryPeak = { peakPssKb: 0, peakRssKb: undefined, samples: 0 };
  const failure: { error?: Error } = {};

  // A failed adb call ends sampling; stop() reports it rather than leaving a rejection unhandled.
  const sampling = (async () => {
    while (state.running) {
      const sample = await sampleAppMemory(adb);
      if (sample) {
        peak.peakPssKb = Math.max(peak.peakPssKb, sample.pssKb);
        if (sample.rssKb !== undefined)
          peak.peakRssKb = Math.max(peak.peakRssKb ?? 0, sample.rssKb);
        peak.samples += 1;
      }
      await delay(memorySampleIntervalMs);
    }
  })().catch((error: unknown) => {
    failure.error = error instanceof Error ? error : new Error(String(error));
  });

  return {
    stop: async () => {
      state.running = false;
      await sampling;
      if (failure.error) throw failure.error;
      return { ...peak };
    },
  };
}

/** Run the work while sampling the app's memory, and return the peak it reached. */
export async function sampleAppMemoryDuring(
  adb: DeviceAdb,
  work: () => Promise<void>,
): Promise<AppMemoryPeak> {
  const sampler = startAppMemorySampler(adb);
  try {
    await work();
  } catch (error) {
    // The work's failure is the one to report; a sampling failure on top of it would hide it.
    await sampler.stop().catch(() => undefined);
    throw error;
  }
  return sampler.stop();
}
