import { Capacitor, registerPlugin } from '@capacitor/core';

export type CapturedRecord = {
  id: string;
  source: 'sms' | 'notification';
  sourceId: string;
  raw: string;
  receivedAt: number;
  extraction?: unknown;
  modelOutput?: unknown;
  modelProgress?: unknown[];
  backgroundResume?: boolean;
  readAttempts?: number;
  nextReadAt?: number;
};

type CaptureStatus = {
  enabled: boolean;
  autoRead: boolean;
  backgroundRead?: boolean;
  captureError: boolean;
  sms: string;
  notificationAccess: boolean;
  notificationConnected: boolean;
  notificationContentHidden?: boolean;
};

type CaptureSources = {
  ownerId: string;
  packages: string[];
  senders: string[];
  apps: { package: string; label: string }[];
};

export type CaptureSettings = {
  ownerId: string;
  enabled: boolean;
  autoRead?: boolean;
  backgroundRead?: boolean;
  packages: string[];
  senders: string[];
};

type OwnerOptions = { ownerId: string };

type RecordOptions = { ownerId: string; id: string };

type ReadAttempt = { attemptId: string; readAttempts: number; nextReadAt: number };

type SaveExtractionOptions = RecordOptions & { attemptId: string; extraction: string };

export type FinancialCapturePlugin = {
  status(): Promise<CaptureStatus>;
  sources(): Promise<CaptureSources>;
  configure(options: CaptureSettings): Promise<void>;
  suspend(options: OwnerOptions): Promise<void>;
  requestSmsPermission(): Promise<{ sms: string }>;
  openNotificationSettings(): Promise<void>;
  pending(options: OwnerOptions): Promise<{ records: CapturedRecord[] }>;
  beginRead(options: RecordOptions): Promise<{ attempt: ReadAttempt | null }>;
  saveExtraction(options: SaveExtractionOptions): Promise<void>;
  acknowledge(options: RecordOptions): Promise<void>;
  clear(options: OwnerOptions): Promise<void>;
};

export const isAndroid = Capacitor.getPlatform() === 'android';

export const capture = registerPlugin<FinancialCapturePlugin>('FinancialCapture');
