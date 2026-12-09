import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

export const FOUNDATION_QUEUE_NAME = 'moffice-foundation';

@Processor(FOUNDATION_QUEUE_NAME)
export class FoundationQueueProcessor extends WorkerHost {
  private readonly logger = new Logger(FoundationQueueProcessor.name);

  async process(job: Job<{ pingAt?: string }>): Promise<{ ok: true; processedAtUtc: string }> {
    this.logger.debug({ jobId: job.id, name: job.name }, 'Processed foundation background job');
    return {
      ok: true,
      processedAtUtc: new Date().toISOString(),
    };
  }
}
