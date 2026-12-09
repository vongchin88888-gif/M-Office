import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';

async function bootstrapWorker(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
  const logger = app.get(Logger);
  app.useLogger(logger);
  app.enableShutdownHooks();
  logger.log(
    `M-Office Background Worker active (role=${process.env.API_RUNTIME_ROLE ?? 'worker'}, env=${process.env.DEPLOYMENT_ENV ?? process.env.NODE_ENV ?? 'development'})`,
  );

  const shutdown = async (signal: string) => {
    logger.log(`Shutting down M-Office worker cleanly on ${signal}...`);
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrapWorker();
