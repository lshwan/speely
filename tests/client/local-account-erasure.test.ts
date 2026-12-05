import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({
  isAndroid: false,
  captureOwnerId: undefined as string | undefined,
  steps: [] as string[],
}));

const marker = () => device.steps.push(`marker:${erasingAccountOwner()}`);

vi.mock('../../app/native/capture', () => ({
  get isAndroid() {
    return device.isAndroid;
  },
  capture: {
    sources: async () => ({ ownerId: device.captureOwnerId }),
    configure: async (settings: { ownerId: string; enabled: boolean }) => {
      device.steps.push(`capture-off:${settings.ownerId}:${settings.enabled}`);
    },
  },
}));

vi.mock('../../app/selected-group', () => ({
  forgetSelectedGroup: (ownerId: string) => device.steps.push(`group:${ownerId}`),
}));

vi.mock('../../app/account/deleted-account-storage', () => ({
  deleteLocalAccountStorage: async (ownerId: string) => {
    marker();
    device.steps.push(`storage:${ownerId}`);
  },
}));

vi.mock('../../app/offline/native-outbox', () => ({
  eraseNativeOutboxKey: async (ownerId: string) => device.steps.push(`outbox:${ownerId}`),
}));

vi.mock('../../app/offline/last-session', () => ({
  forgetLastSessionOf: async (ownerId: string) => device.steps.push(`offline-start:${ownerId}`),
}));

vi.mock('../../app/model/local-model', () => ({
  releaseLocalModels: async () => device.steps.push('models'),
}));

vi.mock('../../app/account/device-erasure-keys', () => ({
  forgetDeviceErasureKeys: (ownerId: string) => device.steps.push(`keys:${ownerId}`),
}));

vi.mock('../../app/account/deletion-attempts', () => ({
  forgetDeletionAttempts: (ownerId: string) => device.steps.push(`attempts:${ownerId}`),
}));

import {
  eraseLocalAccountData,
  forgetErasedAccount,
} from '../../app/account/local-account-erasure';
import { erasingAccountOwner, watchAccountErasureFinished } from '../../app/account/erasure-marker';

const erasingOwner = '6f1c2a4e-1111-4a2b-8c3d-000000000001';
const otherOwner = '6f1c2a4e-1111-4a2b-8c3d-000000000002';

beforeEach(() => {
  const values = new Map<string, string>();

  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, stored: string) => values.set(key, stored),
    removeItem: (key: string) => values.delete(key),
  });

  vi.stubGlobal('window', new EventTarget());
  watchAccountErasureFinished(() => device.steps.push('finished'));
});

afterEach(() => {
  vi.unstubAllGlobals();
  device.isAndroid = false;
  device.captureOwnerId = undefined;
  device.steps = [];
});

it('marks the erasure before deleting anything and clears the mark only after the data is gone', async () => {
  await eraseLocalAccountData(erasingOwner);
  marker();
  forgetErasedAccount(erasingOwner);
  marker();

  expect(device.steps).toEqual([
    `group:${erasingOwner}`,
    `marker:${erasingOwner}`,
    `storage:${erasingOwner}`,
    `offline-start:${erasingOwner}`,
    `outbox:${erasingOwner}`,
    'models',
    `marker:${erasingOwner}`,
    `keys:${erasingOwner}`,
    `attempts:${erasingOwner}`,
    'finished',
    'marker:null',
  ]);
});

it('turns Android capture off when it belongs to the erased account', async () => {
  device.isAndroid = true;
  device.captureOwnerId = erasingOwner;

  await eraseLocalAccountData(erasingOwner);

  expect(device.steps[0]).toBe(`capture-off:${erasingOwner}:false`);
});

it('leaves Android capture on when it belongs to another account', async () => {
  device.isAndroid = true;
  device.captureOwnerId = otherOwner;

  await eraseLocalAccountData(erasingOwner);

  expect(device.steps.some(step => step.startsWith('capture-off'))).toBe(false);
  expect(device.steps).toContain(`storage:${erasingOwner}`);
});
