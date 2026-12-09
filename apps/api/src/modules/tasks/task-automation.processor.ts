import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnModuleInit, forwardRef } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { TasksService } from './tasks.service';

export const TASK_AUTOMATION_QUEUE = 'moffice-tasks';

@Processor(TASK_AUTOMATION_QUEUE)
export class TaskAutomationProcessor extends WorkerHost {
  private readonly logger = new Logger(TaskAutomationProcessor.name);

  constructor(@Inject(forwardRef(() => TasksService)) private readonly tasksService: TasksService) {
    super();
  }

  async process(
    job: Job<{ correlationId?: string; actorUserId?: string }>,
  ): Promise<{ overdueNotifiedCount: number; recurringSpawnedCount: number }> {
    const res = await this.tasksService.runAutomationSweep(
      job.data?.correlationId ?? `bullmq-${job.id ?? 'tasks-sweep'}`,
      job.data?.actorUserId,
    );
    this.logger.debug({ jobId: job.id, ...res }, 'Completed M06 task automation sweep job');
    return res;
  }
}

@Injectable()
export class TaskAutomationSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(TaskAutomationSchedulerService.name);

  constructor(@InjectQueue(TASK_AUTOMATION_QUEUE) private readonly taskQueue: Queue) {}

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    try {
      await this.taskQueue.upsertJobScheduler(
        'm06-periodic-overdue-recurrence-sweep',
        { every: 15 * 60 * 1000 },
        {
          name: 'periodic-overdue-recurrence-sweep',
          data: { correlationId: 'scheduled-sweep' },
          opts: {
            removeOnComplete: true,
            removeOnFail: 25,
          },
        },
      );
    } catch (err) {
      this.logger.warn(
        `Skipping BullMQ periodic M06 schedule registration: ${(err as Error).message}`,
      );
    }
  }

  async enqueueSweep(correlationId: string, actorUserId?: string): Promise<string> {
    const job = await this.taskQueue.add('manual-sweep', {
      correlationId,
      actorUserId,
    });
    return String(job.id ?? correlationId);
  }
}
