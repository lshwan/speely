import type { Database } from '../../../db/database';
import { createEmailVerificationTables } from '../../../server/account/email-verification';
import { createPasswordResetGrantTable } from '../../../server/account/password-reset-grants';
import { createRecoveryMailCooldownTable } from '../../../server/account/recovery-mail-cooldowns';
import { createRecoveryQuarantineTable } from '../../../server/backup/backup';
import { createMailBudgetTable } from '../../../server/mail/mail-budget';
import { createModelDownloadUsageTables } from '../../../server/model/model-downloads';

type LazyTables = { tables: readonly string[]; create: (database: Database) => Promise<void> };

/** Tables a feature creates when it first runs, not a migration; the copy creates them on the other side. */
export const lazyLedgerTables: readonly LazyTables[] = Object.freeze([
  {
    tables: ['verified_emails', 'email_verification_grants'],
    create: createEmailVerificationTables,
  },
  { tables: ['password_reset_grants'], create: createPasswordResetGrantTable },
  { tables: ['recovery_mail_cooldowns'], create: createRecoveryMailCooldownTable },
  { tables: ['recovery_quarantine'], create: createRecoveryQuarantineTable },
  { tables: ['mail_budget'], create: createMailBudgetTable },
  {
    tables: ['model_download_usage', 'model_download_user_usage'],
    create: createModelDownloadUsageTables,
  },
]);
