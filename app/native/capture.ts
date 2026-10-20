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

export const isAndroid = Capacitor.getPlatform() === 'android';

export const capture = registerPlugin<{
  status(): Promise<{
    enabled: boolean;
    autoRead: boolean;
    backgroundRead?: boolean;
    captureError: boolean;
    sms: string;
    notificationAccess: boolean;
    notificationConnected: boolean;
    notificationContentHidden?: boolean;
  }>;
  sources(): Promise<{
    ownerId: string;
    packages: string[];
    senders: string[];
    apps: { package: string; label: string }[];
  }>;
  configure(options: {
    ownerId: string;
    enabled: boolean;
    autoRead?: boolean;
    backgroundRead?: boolean;
    packages: string[];
    senders: string[];
  }): Promise<void>;
  suspend(options: { ownerId: string }): Promise<void>;
  requestSmsPermission(): Promise<{ sms: string }>;
  openNotificationSettings(): Promise<void>;
  pending(options: { ownerId: string }): Promise<{ records: CapturedRecord[] }>;
  beginRead(options: {
    ownerId: string;
    id: string;
  }): Promise<{ attempt: { attemptId: string; readAttempts: number; nextReadAt: number } | null }>;
  saveExtraction(options: {
    ownerId: string;
    id: string;
    attemptId: string;
    extraction: string;
  }): Promise<void>;
  acknowledge(options: { ownerId: string; id: string }): Promise<void>;
  clear(options: { ownerId: string }): Promise<void>;
}>('FinancialCapture');
