import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { AppModule as ApiAppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { AppModule as GatewayAppModule } from '../../services/attendance-gateway/src/app.module';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('E2E Foundation Boot: API Swagger + Attendance Gateway Readiness', () => {
  let apiApp: INestApplication;
  let gatewayApp: INestApplication;
  let apiOrigin = '';
  let gatewayOrigin = '';

  beforeAll(async () => {
    const apiRef = await Test.createTestingModule({
      imports: [ApiAppModule],
    }).compile();
    apiApp = apiRef.createNestApplication();
    apiApp.setGlobalPrefix('api/v1');
    apiApp.useGlobalFilters(new ProblemDetailsExceptionFilter());

    const swaggerConfig = new DocumentBuilder()
      .setTitle('M-Office API')
      .setVersion('0.2.0')
      .build();
    const doc = SwaggerModule.createDocument(apiApp, swaggerConfig);
    SwaggerModule.setup('api/docs', apiApp, doc);

    await apiApp.init();
    await apiApp.listen(0);
    const apiAddr = apiApp.getHttpServer().address();
    const apiPort = typeof apiAddr === 'object' && apiAddr ? apiAddr.port : 0;
    apiOrigin = `http://127.0.0.1:${apiPort}`;

    const gwRef = await Test.createTestingModule({
      imports: [GatewayAppModule],
    }).compile();
    gatewayApp = gwRef.createNestApplication();
    await gatewayApp.init();
    await gatewayApp.listen(0);
    const gwAddr = gatewayApp.getHttpServer().address();
    const gwPort = typeof gwAddr === 'object' && gwAddr ? gwAddr.port : 0;
    gatewayOrigin = `http://127.0.0.1:${gwPort}`;
  });

  afterAll(async () => {
    if (gatewayApp) await gatewayApp.close();
    if (apiApp) await apiApp.close();
  });

  it('serves Swagger/OpenAPI JSON spec alongside /api/v1/health', async () => {
    const healthRes = await fetch(`${apiOrigin}/api/v1/health`);
    expect(healthRes.status).toBe(200);

    const swaggerJsonRes = await fetch(`${apiOrigin}/api/docs-json`);
    expect(swaggerJsonRes.status).toBe(200);
    const spec = (await swaggerJsonRes.json()) as {
      openapi: string;
      paths: Record<string, unknown>;
    };
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.paths['/api/v1/health/ready']).toBeDefined();
    expect(spec.paths['/api/v1/foundation/overview']).toBeDefined();
  });

  it('boots attendance-gateway with Redis readiness and hardware standby mode', async () => {
    const res = await fetch(`${gatewayOrigin}/ready`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      checks: { redis: { status: string }; zktecoAdapter: { status: string } };
    };
    expect(body.status).toBe('ok');
    expect(body.checks.redis.status).toBe('up');
    expect(body.checks.zktecoAdapter.status).toBe('standby');
  });
});
