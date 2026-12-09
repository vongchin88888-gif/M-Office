import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { GatewayEnv } from '@moffice/validation';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const logger = app.get(Logger);
  app.useLogger(logger);

  const config = app.get(ConfigService<GatewayEnv, true>);
  const port = config.get('GATEWAY_PORT', { infer: true });

  app.enableShutdownHooks();
  await app.listen(port);
  logger.log(`M-Office Attendance Gateway listening on http://localhost:${port}/health`);
}

void bootstrap();
