import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnModuleInit, forwardRef } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { REPORTS_QUEUE_NAME, ReportsService } from './reports.service';

@Processor(REPORTS_QUEUE_NAME)
export class ReportsProcessor extends WorkerHost {
  private readonly logger = new Logger(ReportsProcessor.name);

  constructor(
    @Inject(forwardRef(() => ReportsService)) private readonly reportsService: ReportsService,
  ) {
    super();
  }

  async process(
    job: Job<{ jobId?: string; correlationId?: string }>,
  ): Promise<Record<string, unknown>> {
    const corr = job.data?.correlationId ?? `bullmq-${job.id ?? 'reports'}`;
    if (job.name === 'periodic-report-schedule-sweep') {
      const res = await this.reportsService.dispatchDueSchedules(corr);
      this.logger.debug(res, 'Completed M13 periodic report schedule sweep');
      return res;
    }

    if (job.data?.jobId) {
      await this.reportsService.executeBackgroundJob(job.data.jobId, corr);
      return { executedJobId: job.data.jobId };
    }
    return { skipped: true };
  }
}

@Injectable()
export class ReportsSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(ReportsSchedulerService.name);

  constructor(@InjectQueue(REPORTS_QUEUE_NAME) private readonly reportsQueue: Queue) {}

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await this.reportsQueue.upsertJobScheduler(
        'm13-periodic-report-schedule-sweep',
        { every: 60 * 1000 },
        {
          name: 'periodic-report-schedule-sweep',
          data: { correlationId: 'scheduled-report-sweep' },
          opts: {
            removeOnComplete: true,
            removeOnFail: 25,
          },
        },
      );
    } catch (err) {
      this.logger.warn(
        `Skipping BullMQ periodic M13 schedule registration: ${(err as Error).message}`,
      );
    }
  }
}
