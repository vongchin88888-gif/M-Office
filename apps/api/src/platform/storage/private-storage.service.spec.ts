import { describe, expect, it } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { PrivateStorageService } from './private-storage.service';

describe('PrivateStorageService', () => {
  const mockConfig = new ConfigService({
    STORAGE_DRIVER: 'local-private',
    LOCAL_STORAGE_ROOT: './.local-storage-test',
    S3_BUCKET: 'moffice-private',
    STORAGE_SIGNING_SECRET: 'test-signing-secret-32-characters-long',
  });

  it('generates safe module-prefixed keys and verifies HMAC signed tokens', async () => {
    const storage = new PrivateStorageService(mockConfig as never);
    const key = storage.buildSafeObjectKey('M05', '../../evil-name.PDF');
    expect(key.startsWith('m05/')).toBe(true);
    expect(key.endsWith('.pdf')).toBe(true);
    expect(key).not.toContain('..');

    const signed = await storage.createPresignedDownload(key, 120);
    const parsedUrl = new URL(signed.url, 'http://localhost:4010');
    const sig = parsedUrl.searchParams.get('sig') ?? '';
    const expires = parsedUrl.searchParams.get('expires') ?? '';

    expect(storage.verifyLocalToken('GET', key, expires, sig)).toBe(true);
    expect(storage.verifyLocalToken('PUT', key, expires, sig)).toBe(false);
    expect(storage.verifyLocalToken('GET', 'm05/other.pdf', expires, sig)).toBe(false);
  });

  it('caps signed TTL to <= 300 seconds', async () => {
    const storage = new PrivateStorageService(mockConfig as never);
    const before = Date.now();
    const signed = await storage.createPresignedUpload('m02/test.png', 'image/png', 9999);
    const diffMs = Date.parse(signed.expiresAtUtc) - before;
    expect(diffMs).toBeLessThanOrEqual(301_000);
  });
});
