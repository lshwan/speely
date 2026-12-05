import { categoryConsentVersion } from '../../../domain/jev-category';
import { startCategoryDelayProxy } from '../category-delay-proxy';
import { startDesignSaveFaultProxy } from '../design-save-fault-proxy';
import { startImportFaultProxy } from '../import-fault-proxy';
import { conflictAccountEmail, startIOSConflictFixture } from './ios-conflict-fixture';
import {
  designConflictAccountEmail,
  startIOSDesignConflictFixture,
} from './ios-design-conflict-fixture';
import { startIOSRemoteErasureFixture } from './ios-remote-erasure-fixture';
import type { SyntheticCardFile } from './ios-file-fixture';
import { syntheticAccountPassword, type SessionSeedPlan } from './seeded-session';
import { z } from 'zod';
import { iosAppOrigin } from './ios-suite-server';
import type { XcodeScheme } from './xcode-tests';

/** What stands between the app and the test's server, or what the server holds before the app starts. */
export type CaseFixture =
  | { type: 'none' }
  | { type: 'people-accounts' }
  | { type: 'import-fault'; mode: 'response-loss' | 'refresh' }
  | { type: 'category-delay' }
  | { type: 'design-save-fault' }
  | { type: 'design-conflict' }
  | { type: 'transaction-conflict'; mode: 'confirm' | 'people' }
  | { type: 'remote-erasure' };

/** Checks that read the simulator itself right after the case, before the next case resets the app. */
export type SimulatorCheck =
  'private-native-framework' | 'erased-storage' | 'deleted-account-key-absent';

export type SuiteCase = {
  /** The case's name in reports and in `--only`. */
  name: string;
  scheme: XcodeScheme;
  method: string;
  fixture: CaseFixture;
  file?: SyntheticCardFile;
  /** The independent verifier that re-reads the case's report and ledger, run as `tsx <script> <report> <output>`. */
  verifier?: string;
  simulatorChecks?: readonly SimulatorCheck[];
  /** Server responses the case must have produced, so a test cannot pass by never reaching the flow. */
  requiredResponses?: readonly RequiredResponse[];
  /**
   * Starts the case signed in, so it opens no auth-form keyboard. Absent, the case signs up or in through
   * the form itself: its subject is the auth flow.
   */
  seededSession?: SessionSeedPlan;
};

export type RequiredResponse = { method: string; route: string; status: number };

const extractionRead: RequiredResponse = {
  method: 'POST',
  route: '/api/extraction/read',
  status: 200,
};

const categorySuggestion: RequiredResponse = {
  method: 'POST',
  route: '/api/categories/suggest',
  status: 200,
};

const uiCase = (
  name: string,
  method: string,
  options: Omit<SuiteCase, 'name' | 'method' | 'scheme' | 'fixture'> & { fixture?: CaseFixture },
): SuiteCase => ({
  name,
  scheme: 'SpeelyUITests',
  method,
  fixture: options.fixture ?? { type: 'none' },
  ...options,
});

const verifierDirectory = 'scripts/device/ios';

const peopleOwnerEmail = 'ios-people@example.test';

const fileVerifier = `${verifierDirectory}/verify-ios-file.ts`;

/** Every iOS check, in the order the suite runs them. */
export const suiteCases: readonly SuiteCase[] = Object.freeze([
  uiCase('local', 'testAccountManualAndPastedText', {
    verifier: `${verifierDirectory}/verify-ios-local.ts`,
    requiredResponses: [extractionRead],
    simulatorChecks: ['private-native-framework'],
  }),
  uiCase('session-restart', 'testSessionRepeatedRestart', {
    verifier: `${verifierDirectory}/verify-ios-session-restart.ts`,
  }),
  uiCase('password', 'testPasswordChange', {
    verifier: `${verifierDirectory}/verify-ios-password.ts`,
  }),
  uiCase('draft', 'testManualDraftRestart', {
    seededSession: { type: 'new-account', name: 'iOS Draft Tester' },
    verifier: `${verifierDirectory}/verify-ios-draft.ts`,
  }),
  uiCase('duplicate', 'testDuplicatePaymentReview', {
    seededSession: { type: 'new-account', name: 'iOS Duplicate Tester' },
    verifier: `${verifierDirectory}/verify-ios-duplicate.ts`,
  }),
  uiCase('missing-year', 'testNativeMissingYear', {
    seededSession: { type: 'new-account', name: 'iOS Missing Year Tester' },
    verifier: `${verifierDirectory}/verify-ios-missing-year.ts`,
  }),
  uiCase('file', 'testNativeFileImport', {
    seededSession: { type: 'new-account', name: 'iOS File Tester' },
    file: { type: 'text', encoding: 'utf8' },
    verifier: fileVerifier,
  }),
  uiCase('file-utf16', 'testNativeFileImport', {
    seededSession: { type: 'new-account', name: 'iOS File Tester' },
    file: { type: 'text', encoding: 'utf16le' },
    verifier: fileVerifier,
  }),
  uiCase('csv', 'testNativeCSVImport', {
    seededSession: { type: 'new-account', name: 'iOS File Tester' },
    file: { type: 'csv' },
    verifier: fileVerifier,
  }),
  uiCase('import-draft', 'testImportDraftRestart', {
    seededSession: { type: 'new-account', name: 'iOS File Tester' },
    file: { type: 'text', encoding: 'utf8' },
    verifier: fileVerifier,
  }),
  uiCase('extraction-failure', 'testNativeExtractionFailure', {
    seededSession: { type: 'new-account', name: 'iOS File Tester' },
    file: { type: 'unreadable-row' },
    verifier: fileVerifier,
  }),
  uiCase('table', 'testNativeTableImport', {
    seededSession: { type: 'new-account', name: 'iOS File Tester' },
    file: { type: 'xlsx', rows: 'purchases-only' },
    verifier: fileVerifier,
  }),
  uiCase('jev', 'testNativeJevTableImport', {
    seededSession: { type: 'new-account', name: 'iOS File Tester' },
    file: { type: 'xlsx', rows: 'purchases-only' },
    verifier: fileVerifier,
    requiredResponses: [categorySuggestion],
  }),
  uiCase('table-batch', 'testNativeTableBatch', {
    seededSession: { type: 'new-account', name: 'iOS File Tester' },
    file: { type: 'xlsx', rows: 'hundred-rows-before' },
    verifier: fileVerifier,
  }),
  uiCase('table-draft', 'testNativeTableDraftRestart', {
    seededSession: { type: 'new-account', name: 'iOS File Tester' },
    file: { type: 'xlsx', rows: 'hundred-blank-rows-before' },
    verifier: fileVerifier,
  }),
  uiCase('table-cancel', 'testNativeTableCategoryCancel', {
    seededSession: { type: 'new-account', name: 'iOS File Tester' },
    fixture: { type: 'category-delay' },
    file: { type: 'xlsx', rows: 'twenty-four-coffee-rows-after' },
    verifier: fileVerifier,
  }),
  uiCase('categories', 'testSharedCategories', {
    seededSession: { type: 'new-account', name: 'iOS Category Tester' },
    verifier: `${verifierDirectory}/verify-ios-categories.ts`,
  }),
  uiCase('people', 'testTransactionPeople', {
    seededSession: { type: 'fixture-account', email: peopleOwnerEmail },
    fixture: { type: 'people-accounts' },
    verifier: `${verifierDirectory}/verify-ios-people.ts`,
  }),
  uiCase('conflict', 'testTransactionConflict', {
    seededSession: { type: 'fixture-account', email: conflictAccountEmail },
    fixture: { type: 'transaction-conflict', mode: 'confirm' },
    verifier: `${verifierDirectory}/verify-ios-conflict.ts`,
  }),
  uiCase('conflict-latest', 'testTransactionConflictLatest', {
    seededSession: { type: 'fixture-account', email: conflictAccountEmail },
    fixture: { type: 'transaction-conflict', mode: 'confirm' },
    verifier: `${verifierDirectory}/verify-ios-conflict-latest.ts`,
  }),
  uiCase('people-conflict', 'testPeopleConflict', {
    seededSession: { type: 'fixture-account', email: conflictAccountEmail },
    fixture: { type: 'transaction-conflict', mode: 'people' },
    verifier: `${verifierDirectory}/verify-ios-people-conflict.ts`,
  }),
  uiCase('people-conflict-latest', 'testPeopleConflictLatest', {
    seededSession: { type: 'fixture-account', email: conflictAccountEmail },
    fixture: { type: 'transaction-conflict', mode: 'people' },
    verifier: `${verifierDirectory}/verify-ios-people-conflict-latest.ts`,
  }),
  uiCase('design-save', 'testDesignSaveRestart', {
    seededSession: { type: 'new-account', name: 'iOS Design Save Tester' },
    fixture: { type: 'design-save-fault' },
    verifier: `${verifierDirectory}/verify-ios-design-save.ts`,
  }),
  uiCase('design-draft', 'testDesignDraftRestart', {
    seededSession: { type: 'new-account', name: 'iOS Design Draft Tester' },
    verifier: `${verifierDirectory}/verify-ios-design-draft.ts`,
  }),
  uiCase('design-conflict', 'testDesignConflict', {
    seededSession: { type: 'fixture-account', email: designConflictAccountEmail },
    fixture: { type: 'design-conflict' },
    verifier: `${verifierDirectory}/verify-ios-design-conflict.ts`,
  }),
  uiCase('design-conflict-latest', 'testDesignConflictLatest', {
    seededSession: { type: 'fixture-account', email: designConflictAccountEmail },
    fixture: { type: 'design-conflict' },
    verifier: `${verifierDirectory}/verify-ios-design-conflict-latest.ts`,
  }),
  uiCase('outbox', 'testImportOutboxRestart', {
    seededSession: { type: 'new-account', name: 'iOS Outbox Tester' },
    fixture: { type: 'import-fault', mode: 'response-loss' },
    verifier: `${verifierDirectory}/verify-ios-outbox.ts`,
  }),
  uiCase('refresh', 'testImportRefreshRecovery', {
    seededSession: { type: 'new-account', name: 'iOS Refresh Tester' },
    fixture: { type: 'import-fault', mode: 'refresh' },
    verifier: `${verifierDirectory}/verify-ios-refresh.ts`,
  }),
  uiCase('deletion', 'testAccountDeletion', {
    verifier: `${verifierDirectory}/verify-ios-deletion.ts`,
  }),
  uiCase('remote-deletion', 'testRemoteAccountDeletion', {
    fixture: { type: 'remote-erasure' },
    verifier: `${verifierDirectory}/verify-ios-deletion.ts`,
    simulatorChecks: ['erased-storage', 'deleted-account-key-absent'],
  }),
  {
    name: 'key-erasure',
    scheme: 'SpeelyCryptoTests',
    method: 'testKeyErasurePreservesOtherAccountAndPreventsRecreation',
    fixture: { type: 'none' },
  },
]);

/** A fixture in front of the test's server: the origin the app talks to, and what it observed. */
export type RunningFixture = {
  origin: string;
  /** Report fields under the names the verifiers read. */
  reportFields: () => Record<string, unknown>;
  /** Throws when the fault or remote change the case depends on did not happen. */
  assertObserved: () => void;
  close: () => void;
};

const passThrough = (
  origin: string,
  reportFields: Record<string, unknown> = {},
): RunningFixture => ({
  origin,
  reportFields: () => reportFields,
  assertObserved: () => {},
  close: () => {},
});

type SetupAccount = { userId: string; csrf: string; cookie: string };

const registrationSchema = z.object({ user: z.object({ id: z.string() }), csrf: z.string() });

const meSchema = z.object({ groups: z.array(z.object({ id: z.string() })) });

const inviteSchema = z.object({ token: z.string() });

async function registerSetupAccount(
  origin: string,
  name: string,
  email: string,
): Promise<SetupAccount> {
  const response = await fetch(`${origin}/api/auth/register`, {
    method: 'POST',
    headers: { origin: iosAppOrigin, 'content-type': 'application/json' },
    body: JSON.stringify({
      name,
      email,
      password: syntheticAccountPassword,
      categoryConsent: categoryConsentVersion,
    }),
  });
  if (!response.ok) throw new Error(`Synthetic account setup failed: ${response.status}`);
  const registered = registrationSchema.parse(await response.json());
  const cookie = response.headers
    .getSetCookie()
    .find(setCookie => setCookie.startsWith('speely_session='))
    ?.split(';')[0];
  if (!cookie) throw new Error('Synthetic account setup returned no session');
  return { userId: registered.user.id, csrf: registered.csrf, cookie };
}

async function setupRequest(options: {
  origin: string;
  path: string;
  account: SetupAccount;
  body?: unknown;
}): Promise<unknown> {
  const { origin, path, account, body } = options;
  const response = await fetch(`${origin}/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      origin: iosAppOrigin,
      cookie: account.cookie,
      'x-csrf-token': account.csrf,
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Synthetic setup failed: ${path}, ${response.status}`);
  return response.json();
}

/** Two accounts sharing the owner's ledger, made through the real register, invite and join API. */
async function preparePeopleAccounts(origin: string): Promise<Record<string, unknown>> {
  const owner = await registerSetupAccount(origin, 'iOS People Tester', peopleOwnerEmail);
  const partner = await registerSetupAccount(origin, 'iOS Partner', 'ios-partner@example.test');
  const me = meSchema.parse(await setupRequest({ origin, path: '/me', account: owner }));
  const groupId = me.groups[0]?.id;
  if (!groupId) throw new Error('The synthetic owner has no ledger');
  const invite = inviteSchema.parse(
    await setupRequest({ origin, path: `/groups/${groupId}/invites`, account: owner, body: {} }),
  );
  await setupRequest({
    origin,
    path: '/invites/join',
    account: partner,
    body: { token: invite.token },
  });
  return {
    ownerId: owner.userId,
    spouseId: partner.userId,
    groupId,
    provenance:
      'Two synthetic accounts and spouse membership prepared through actual API; transactions and dashboard will be entered in XCTest UI',
  };
}

function assertThat(condition: boolean, failure: string): void {
  if (!condition) throw new Error(failure);
}

/** Starts the case's fixture against the case's server. */
export async function startFixture(
  fixture: CaseFixture,
  server: { origin: string; databasePath: string },
): Promise<RunningFixture> {
  switch (fixture.type) {
    case 'none':
      return passThrough(server.origin);
    case 'people-accounts':
      return passThrough(server.origin, {
        peopleFixture: await preparePeopleAccounts(server.origin),
      });
    case 'import-fault': {
      const refresh = fixture.mode === 'refresh';
      const fault = await startImportFaultProxy(server.origin, fixture.mode, refresh);
      return {
        origin: fault.origin,
        reportFields: () => ({ transportFault: fault.evidence() }),
        assertObserved: () => {
          const evidence = fault.evidence();
          if (refresh)
            assertThat(
              evidence.failedReads === 1 &&
                evidence.importWrites === 1 &&
                evidence.failedStartupReads === 1,
              'Expected one committed import and one forced refresh failure',
            );
          else
            assertThat(
              evidence.droppedResponses > 0 && evidence.resumed,
              'Expected a lost save response and a resend after the restart',
            );
        },
        close: fault.close,
      };
    }
    case 'category-delay': {
      const delay = await startCategoryDelayProxy(server.origin);
      return {
        origin: delay.origin,
        reportFields: () => ({ categoryDelay: delay.evidence() }),
        assertObserved: () => {
          const evidence = delay.evidence();
          assertThat(
            evidence.requests === 2 &&
              evidence.successfulResponses === 2 &&
              evidence.delayedResponses === 1,
            'Expected one delayed cancelled suggestion and one successful retry',
          );
        },
        close: delay.close,
      };
    }
    case 'design-save-fault': {
      const fault = await startDesignSaveFaultProxy(server.origin);
      return {
        origin: fault.origin,
        reportFields: () => ({ designSaveFault: fault.evidence() }),
        assertObserved: () => {
          const evidence = fault.evidence();
          assertThat(
            evidence.droppedResponses > 0 && evidence.resumed && evidence.successfulWrites >= 2,
            'Expected a lost design save response and its confirmed retry',
          );
        },
        close: fault.close,
      };
    }
    case 'design-conflict': {
      const conflict = await startIOSDesignConflictFixture(server.origin);
      return {
        origin: conflict.origin,
        reportFields: () => ({ designConflictFixture: conflict.evidence() }),
        assertObserved: () => {},
        close: conflict.close,
      };
    }
    case 'transaction-conflict': {
      const conflict = await startIOSConflictFixture(server.origin, fixture.mode);
      return {
        origin: conflict.origin,
        reportFields: () => ({ conflictFixture: conflict.evidence() }),
        assertObserved: () => {},
        close: conflict.close,
      };
    }
    case 'remote-erasure': {
      const erasure = await startIOSRemoteErasureFixture(server.origin, server.databasePath);
      return {
        origin: erasure.origin,
        reportFields: () => ({ remoteErasure: erasure.evidence() }),
        assertObserved: () =>
          assertThat(erasure.evidence().completed, 'The remote account deletion did not complete'),
        close: erasure.close,
      };
    }
    default: {
      const unhandled: never = fixture;
      throw new Error(`Unknown fixture ${JSON.stringify(unhandled)}`);
    }
  }
}
