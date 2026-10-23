import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { judgeInstalledOrigin, type InstalledAppFiles } from '../android/installed-app-origin';

async function webBundleScripts(publicDirectory: string): Promise<string> {
  const entries = await readdir(publicDirectory, { recursive: true });
  const scripts = entries.filter(entry => entry.endsWith('.js')).sort();
  const contents = await Promise.all(
    scripts.map(script => readFile(join(publicDirectory, script), 'utf8')),
  );
  return contents.join('\n');
}

async function appBundleFiles(appBundlePath: string): Promise<InstalledAppFiles> {
  return {
    capacitorConfigJson: await readFile(join(appBundlePath, 'capacitor.config.json'), 'utf8'),
    webBundleScripts: await webBundleScripts(join(appBundlePath, 'public')),
  };
}

/** Refuses an app bundle whose own files name any API origin but the suite's switchboard. */
export async function assertAppTargets(appBundlePath: string, suiteOrigin: string): Promise<void> {
  const verdict = judgeInstalledOrigin(await appBundleFiles(appBundlePath), suiteOrigin);
  switch (verdict.type) {
    case 'suite':
      return;
    case 'other':
      throw new Error(
        `${appBundlePath} is built for ${verdict.builtOrigin}, not the suite's ${suiteOrigin}`,
      );
    case 'unknown':
      throw new Error(`Cannot tell which server ${appBundlePath} talks to: ${verdict.reason}`);
    default: {
      const unhandled: never = verdict;
      throw new Error(`Unknown origin verdict ${JSON.stringify(unhandled)}`);
    }
  }
}
