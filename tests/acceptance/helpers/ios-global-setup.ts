import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildSimulatorTestApp } from '../../../scripts/device/ios/ios-app-build';
import {
  acceptanceSimulatorName,
  prepareSuiteSimulator,
  releaseSuiteSimulator,
} from '../../../scripts/device/ios/ios-simulator';
import { acceptanceUrlVariable, phoneAcceptanceOrigin } from './acceptance-target';
import { acceptanceSimulatorVariable, rubyVariable } from './ios-settings';

/**
 * Builds the candidate's iOS app with the deployment's HTTPS origin built in, on an erased simulator of
 * its own, before any case; the returned teardown erases the simulator again.
 */
export default async function iosGlobalSetup(): Promise<() => Promise<void>> {
  if (process.platform !== 'darwin')
    throw new Error('The iOS acceptance cases need macOS with Xcode.');
  const origin = phoneAcceptanceOrigin(process.env[acceptanceUrlVariable]);
  const logDirectory = resolve('reports/acceptance-ios', String(Date.now()));
  await mkdir(logDirectory, { recursive: true });

  const simulator = await prepareSuiteSimulator(acceptanceSimulatorName);
  try {
    await buildSimulatorTestApp({
      logDirectory,
      simulator,
      origin,
      ruby: process.env[rubyVariable] || 'ruby',
      schemes: ['SpeelyUITests'],
      authFields: 'product',
      // Nothing aborts the build from here: Ctrl-C and the staging run's TERM reach xcodebuild directly.
      interrupted: new AbortController().signal,
    });
  } catch (error) {
    await releaseSuiteSimulator(simulator);
    throw error;
  }
  console.error(`iOS app built for ${origin} on ${simulator.name}; build logs in ${logDirectory}`);
  process.env[acceptanceSimulatorVariable] = JSON.stringify(simulator);
  return () => releaseSuiteSimulator(simulator);
}
