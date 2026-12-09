import { describe, expect, it } from 'vitest';
import { apiEnvSchema, prodBootstrapAdminSchema, updateMaintenanceModeSchema } from './index';

describe('Phase 20 deployment, environment separation & maintenance mode validation', () => {
  it('blocks DEMO_MODE in staging/production while keeping dedicated backup keys mandatory', () => {
    const baseValid = {
      NODE_ENV: 'production',
      DEPLOYMENT_ENV: 'production',
      API_RUNTIME_ROLE: 'api',
      DATABASE_URL: 'postgresql://moffice_prod:secret@postgres:5432/moffice_prod',
      STORAGE_SIGNING_SECRET: 'b'.repeat(64),
      JWT_ACCESS_SECRET: 'c'.repeat(64),
      JWT_REFRESH_SECRET: 'd'.repeat(64),
      DEVICE_CREDENTIAL_KEY: 'e'.repeat(64),
      GATEWAY_INTERNAL_TOKEN: 'f'.repeat(64),
      BACKUP_ENCRYPTION_KEY: 'a'.repeat(64),
      BACKUP_SCHEDULER_ENABLED: 'true',
      DEMO_MODE: false,
    };
    expect(apiEnvSchema.safeParse(baseValid).success).toBe(true);

    const demoInStaging = apiEnvSchema.safeParse({
      ...baseValid,
      NODE_ENV: 'development',
      DEPLOYMENT_ENV: 'staging',
      DEMO_MODE: true,
    });
    expect(demoInStaging.success).toBe(false);

    const devKeyInProd = apiEnvSchema.safeParse({
      ...baseValid,
      BACKUP_ENCRYPTION_KEY: 'dev-only-backup-encryption-key-replace-in-prod-32b',
    });
    expect(devKeyInProd.success).toBe(false);
  });

  it('validates maintenance mode payloads and production super-admin bootstrap input', () => {
    const maint = updateMaintenanceModeSchema.safeParse({
      enabled: true,
      noticeLo: 'ກຳລັງປັບປຸງຖານຂໍ້ມູນລະບົບຊົ່ວຄາວ',
      noticeEn: 'Scheduled database maintenance in progress',
      estimatedEndAtUtc: '2026-12-08T18:00:00.000Z',
    });
    expect(maint.success).toBe(true);

    const weakBootstrap = prodBootstrapAdminSchema.safeParse({
      username: 'lhse.sysadmin',
      email: 'sysadmin@lhse.la',
      password: 'weak',
    });
    expect(weakBootstrap.success).toBe(false);

    const strongBootstrap = prodBootstrapAdminSchema.safeParse({
      username: 'lhse.sysadmin',
      email: 'sysadmin@lhse.la',
      password: 'Prod!StrongPassword#2026',
    });
    expect(strongBootstrap.success).toBe(true);
  });
});
