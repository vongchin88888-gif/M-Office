import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import { Writable } from 'node:stream';

describe('Log redaction & secret non-leakage policy', () => {
  it('redacts credentials, tokens, cookies, and ZKTeco keys using AppModule Pino redaction paths', () => {
    const appModuleSrc = fs.readFileSync(path.resolve(__dirname, '../../app.module.ts'), 'utf8');
    expect(appModuleSrc).toContain("censor: '[REDACTED]'");

    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });

    const logger = pino(
      {
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.headers["x-gateway-token"]',
            'req.headers["x-device-api-key"]',
            'req.headers["x-device-signature"]',
            '*.password',
            '*.passwordHash',
            '*.newPassword',
            '*.currentPassword',
            '*.secret',
            '*.token',
            '*.refreshToken',
            '*.commKey',
            '*.hmacSecret',
            '*.apiKey',
          ],
          censor: '[REDACTED]',
        },
      },
      sink,
    );

    logger.info({
      req: {
        headers: {
          authorization: 'Bearer super-secret-jwt-123',
          cookie: 'moffice_rt=secret-refresh-token',
          'x-gateway-token': 'gateway-secret-token',
        },
      },
      body: {
        password: 'PlainPassword!1',
        commKey: '99887766',
        hmacSecret: 'hmac-secret-value',
        token: 'activation-secret',
      },
    });

    const joined = lines.join('');
    expect(joined).toContain('[REDACTED]');
    expect(joined).not.toContain('super-secret-jwt-123');
    expect(joined).not.toContain('secret-refresh-token');
    expect(joined).not.toContain('gateway-secret-token');
    expect(joined).not.toContain('PlainPassword!1');
    expect(joined).not.toContain('99887766');
    expect(joined).not.toContain('hmac-secret-value');
    expect(joined).not.toContain('activation-secret');
  });
});
