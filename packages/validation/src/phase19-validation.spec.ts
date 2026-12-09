import { describe, expect, it } from 'vitest';
import {
  apiEnvSchema,
  backupTriggerSchema,
  securityAuditQuerySchema,
  updateBackupPolicySchema,
} from './index';

describe('Phase 19 validation schemas', () => {
  it('validates securityAuditQuerySchema, backupTriggerSchema & updateBackupPolicySchema bounds', () => {
    const q = securityAuditQuerySchema.parse({ sourceFilter: 'AUDIT_LOG', page: 2, pageSize: 25 });
    expect(q.sourceFilter).toBe('AUDIT_LOG');
    expect(q.page).toBe(2);

    expect(backupTriggerSchema.parse({ triggerType: 'RESTORE_DRILL' }).triggerType).toBe(
      'RESTORE_DRILL',
    );

    const upd = updateBackupPolicySchema.parse({ retentionDays: 90, isEnabled: true });
    expect(upd.retentionDays).toBe(90);

    expect(updateBackupPolicySchema.safeParse({ retentionDays: 2 }).success).toBe(false);
    expect(updateBackupPolicySchema.safeParse({ retentionDays: 9999 }).success).toBe(false);
  });

  it('rejects insecure default BACKUP_ENCRYPTION_KEY in production mode', () => {
    const prodBad = apiEnvSchema.safeParse({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      STORAGE_SIGNING_SECRET: 's'.repeat(32),
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'r'.repeat(32),
      DEVICE_CREDENTIAL_KEY: 'd'.repeat(32),
      GATEWAY_INTERNAL_TOKEN: 'g'.repeat(32),
    });
    expect(prodBad.success).toBe(false);

    const prodGood = apiEnvSchema.safeParse({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      STORAGE_SIGNING_SECRET: 's'.repeat(32),
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'r'.repeat(32),
      DEVICE_CREDENTIAL_KEY: 'd'.repeat(32),
      GATEWAY_INTERNAL_TOKEN: 'g'.repeat(32),
      BACKUP_ENCRYPTION_KEY: 'prod-unique-random-key-32-chars-minimum-ok',
    });
    expect(prodGood.success).toBe(true);
  });
});
