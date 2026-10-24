import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { testRunnerEnvironment } from '../../scripts/device/ios/xcode-tests';
import {
  acceptanceSimulatorName,
  suiteSimulatorName,
} from '../../scripts/device/ios/ios-simulator';
import {
  acceptanceSimulatorVariable,
  admittedSimulator,
  caseRunnerVariables,
} from '../acceptance/helpers/ios-settings';

const account = {
  name: 'iOS Tester',
  email: 'delivered+acceptance-synthetic@resend.dev',
  password: 'synthetic-password',
};

describe('iOS acceptance case account', () => {
  it('reaches the XCUITest process as the case account, through the variables xcodebuild forwards', () => {
    expect(testRunnerEnvironment(caseRunnerVariables({ account }))).toEqual({
      TEST_RUNNER_SPEELY_ACCEPTANCE_EMAIL: account.email,
      TEST_RUNNER_SPEELY_ACCEPTANCE_PASSWORD: account.password,
    });
  });

  it('names only variables the XCUITests read', () => {
    const swiftTests = readFileSync('ios/App/SpeelyUITests/SpeelyUITests.swift', 'utf8');
    const names = Object.keys(caseRunnerVariables({ account, changedPassword: 'synthetic' }));
    expect(names.filter(name => !swiftTests.includes(`runnerEnvironment["${name}"]`))).toEqual([]);
  });

  it('carries the new password only to a case that changes it', () => {
    expect(caseRunnerVariables({ account, changedPassword: 'synthetic-new-password' })).toEqual({
      SPEELY_ACCEPTANCE_EMAIL: account.email,
      SPEELY_ACCEPTANCE_PASSWORD: account.password,
      SPEELY_ACCEPTANCE_CHANGED_PASSWORD: 'synthetic-new-password',
    });
  });
});

describe('iOS acceptance simulator', () => {
  const recorded = (name: string) => ({
    [acceptanceSimulatorVariable]: JSON.stringify({
      name,
      udid: 'SYNTHETIC-UDID',
      runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-3',
    }),
  });

  it('is the one global setup prepared', () => {
    expect(admittedSimulator(recorded(acceptanceSimulatorName)).udid).toBe('SYNTHETIC-UDID');
  });

  it('refuses a run that skipped global setup', () => {
    expect(() => admittedSimulator({})).toThrow(/playwright\.acceptance-ios\.config\.ts/);
  });

  it('refuses any other simulator, the local suite one included', () => {
    expect(() => admittedSimulator(recorded(suiteSimulatorName))).toThrow(
      `The iOS acceptance cases run only on ${acceptanceSimulatorName}`,
    );
  });
});
