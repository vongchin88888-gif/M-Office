import { describe, expect, it } from 'vitest';
import {
  computeTotpCode,
  decryptSecretAesGcm,
  encryptSecretAesGcm,
  generateBackupCodes,
  generateTotpSecret,
  hashPasswordArgon2id,
  verifyPasswordHash,
  verifyTotpCode,
} from './crypto.util';

describe('crypto.util', () => {
  it('hashes and verifies passwords with Argon2id', async () => {
    const hashed = await hashPasswordArgon2id('LhseSecure!2026');
    expect(hashed.startsWith('$argon2id$')).toBe(true);

    const validRes = await verifyPasswordHash(hashed, 'LhseSecure!2026');
    expect(validRes.valid).toBe(true);
    expect(validRes.needsRehash).toBe(false);

    const invalidRes = await verifyPasswordHash(hashed, 'WrongPassword1');
    expect(invalidRes.valid).toBe(false);
  });

  it('encrypts and decrypts MFA secrets via AES-256-GCM', () => {
    const key = 'test-master-key-32-characters-long';
    const secret = generateTotpSecret();
    const enc = encryptSecretAesGcm(secret, key);
    expect(enc).not.toContain(secret);
    expect(decryptSecretAesGcm(enc, key)).toBe(secret);
  });

  it('computes and verifies RFC 6238 TOTP codes and backup codes', () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    const code = computeTotpCode(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code, now)).toBe(true);
    expect(verifyTotpCode(secret, '000000', now + 300_000)).toBe(false);

    const backups = generateBackupCodes(4);
    expect(backups.plain).toHaveLength(4);
    expect(backups.hashed).toHaveLength(4);
  });
});
