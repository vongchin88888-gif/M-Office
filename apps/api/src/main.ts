import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { ApiEnv } from '@moffice/validation';
import cookieParser from 'cookie-parser';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { ProblemDetailsExceptionFilter } from './common/filters/problem-details.filter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  const httpAdapterInstance = app.getHttpAdapter().getInstance() as {
    disable?: (setting: string) => void;
  };
  httpAdapterInstance.disable?.('x-powered-by');

  const logger = app.get(Logger);
  app.useLogger(logger);
  app.use(cookieParser());

  const configService = app.get(ConfigService<ApiEnv, true>);
  const port = configService.get('API_PORT', { infer: true });
  const nodeEnv = configService.get('NODE_ENV', { infer: true });
  const corsOrigins = configService
    .get('CORS_ORIGINS', { infer: true })
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    exposedHeaders: [
      'x-correlation-id',
      'x-ratelimit-limit',
      'x-ratelimit-remaining',
      'retry-after',
    ],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new ProblemDetailsExceptionFilter());

  const swaggerEnabled =
    configService.get('SWAGGER_ENABLED', { infer: true }) ?? nodeEnv !== 'production';
  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('M-Office Enterprise Digital Office API (LHSE)')
      .setDescription(
        'Modular Monolith REST API for Lao State Enterprise Holding (LHSE) — OpenAPI 3.1',
      )
      .setVersion('0.2.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  app.enableShutdownHooks();
  const server = await app.listen(port);
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;
  logger.log(`M-Office API listening on http://localhost:${port}/api/v1 (Swagger: /api/docs)`);
}

void bootstrap();
