import { describe, expect, it } from 'vitest';
import {
  apiEnvSchema,
  createUserSchema,
  departmentSchema,
  passwordPolicySchema,
  storagePresignUploadSchema,
  validateEnv,
} from './index';

describe('@moffice/validation', () => {
  const validBase = {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://postgres@localhost:5432/moffice_test',
    STORAGE_DRIVER: 'local-private',
    STORAGE_SIGNING_SECRET: 'a'.repeat(32),
    JWT_ACCESS_SECRET: 'b'.repeat(32),
    JWT_REFRESH_SECRET: 'c'.repeat(32),
    DEVICE_CREDENTIAL_KEY: 'd'.repeat(32),
    GATEWAY_INTERNAL_TOKEN: 'e'.repeat(32),
  };

  it('validates complete API env variables cleanly', () => {
    const env = validateEnv(apiEnvSchema, validBase);
    expect(env.TZ).toBe('Asia/Vientiane');
    expect(env.API_PORT).toBe(4010);
    expect(env.AUTH_LOCKOUT_THRESHOLD).toBe(5);
  });

  it('rejects short JWT secrets and missing S3 credentials when STORAGE_DRIVER=s3', () => {
    expect(() =>
      validateEnv(apiEnvSchema, { ...validBase, JWT_ACCESS_SECRET: 'short' }),
    ).toThrowError(/JWT_ACCESS_SECRET/);

    expect(() => validateEnv(apiEnvSchema, { ...validBase, STORAGE_DRIVER: 's3' })).toThrowError(
      /S3_ENDPOINT/,
    );
  });

  it('rejects DEMO_MODE=true in production', () => {
    expect(() =>
      validateEnv(apiEnvSchema, { ...validBase, NODE_ENV: 'production', DEMO_MODE: 'true' }),
    ).toThrowError(/DEMO_MODE/);
  });

  it('validates configurable department placeholder format', () => {
    const parsed = departmentSchema.parse({
      code: 'DEPT_01',
      nameLo: 'ພະແນກທີ 01',
      nameEn: 'Department 01',
      sortOrder: 1,
    });
    expect(parsed.code).toBe('DEPT_01');
  });

  it('enforces strong password complexity policy and user creation schema', () => {
    expect(() => passwordPolicySchema.parse('weak')).toThrow();
    expect(() => passwordPolicySchema.parse('alllowercase12')).toThrow();
    expect(passwordPolicySchema.parse('StrongPass123')).toBe('StrongPass123');

    const user = createUserSchema.parse({
      username: 'lhse.user1',
      email: 'user1@lhse.local.invalid',
      displayNameLo: 'ຜູ້ໃຊ້ທົດລອງ',
      displayNameEn: 'Test User',
      departmentId: '11111111-1111-4111-8111-111111111111',
      roleAssignments: [{ roleId: '22222222-2222-4222-8222-222222222222' }],
    });
    expect(user.username).toBe('lhse.user1');
  });

  it('rejects disallowed MIME types on private file presign requests', () => {
    expect(() =>
      storagePresignUploadSchema.parse({
        fileName: 'payload.exe',
        mimeType: 'application/x-msdownload',
        sizeBytes: 1024,
        moduleCode: 'M05',
      }),
    ).toThrow();
  });
});
