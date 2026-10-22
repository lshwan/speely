import { managedBackupNamePattern } from '../../../server/backup/backup-retention';

const hourMs = 60 * 60_000;

/** speely-backup.timer's OnCalendar in infra/vm/cloud-init.yaml.tftpl is daily; change both together. */
export const backupIntervalMs = 24 * hourMs;

/** Covers the timer's RandomizedDelaySec=10m, the backup run and its upload. */
export const backupGraceMs = hourMs;

export const maximumBackupAgeMs = backupIntervalMs + backupGraceMs;

/** How far the VM's clock may run ahead of the operator's before a backup counts as from the future. */
export const clockSkewToleranceMs = 5 * 60_000;

export type ListedBackup = { readonly name: string; readonly namedCreatedAt: number };

export type DrillCheckName = 'backup-age' | 'integrity' | 'schema-version' | 'server-health';

export type DrillCheck = {
  readonly check: DrillCheckName;
  readonly passed: boolean;
  readonly detail: string;
};

export type TableRowCount = { readonly table: string; readonly rows: number };

/** The newest managed archive by the time in its name; receipts and other objects are ignored. */
export function newestListedBackup(objectNames: readonly string[]): ListedBackup | undefined {
  let newest: ListedBackup | undefined;

  for (const name of objectNames) {
    if (!managedBackupNamePattern.test(name)) continue;
    const namedCreatedAt = Number(name.split('-')[1]);
    if (!newest || namedCreatedAt > newest.namedCreatedAt) newest = { name, namedCreatedAt };
  }

  return newest;
}

export function backupAgeCheck(createdAt: number, now: number): DrillCheck {
  const ageMs = now - createdAt;
  const ageHours = (ageMs / hourMs).toFixed(1);
  const limitHours = maximumBackupAgeMs / hourMs;

  if (ageMs < -clockSkewToleranceMs)
    return {
      check: 'backup-age',
      passed: false,
      detail: `newest backup is dated ${(-ageMs / hourMs).toFixed(1)} h in the future`,
    };

  return {
    check: 'backup-age',
    passed: ageMs <= maximumBackupAgeMs,
    detail: `newest backup is ${ageHours} h old; the limit is ${limitHours} h`,
  };
}

/** `PRAGMA integrity_check` answers exactly one row, `ok`, for a sound database. */
export function integrityCheck(messages: readonly string[]): DrillCheck {
  const passed = messages.length === 1 && messages[0] === 'ok';
  return {
    check: 'integrity',
    passed,
    detail: passed ? 'ok' : `${messages.length} integrity problem(s) reported`,
  };
}

export function schemaVersionCheck(restoredVersion: number, expectedVersion: number): DrillCheck {
  return {
    check: 'schema-version',
    passed: restoredVersion === expectedVersion,
    detail: `restored schema version ${restoredVersion}; this checkout's migrations end at ${expectedVersion}`,
  };
}

export function serverHealthCheck(failure: string | undefined): DrillCheck {
  return {
    check: 'server-health',
    passed: failure === undefined,
    detail: failure ?? 'server booted on the restored copy and answered /api/health',
  };
}

export function isDrillPassed(checks: readonly DrillCheck[]): boolean {
  return checks.length > 0 && checks.every(check => check.passed);
}
