import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnModuleInit, forwardRef } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { VehiclesService } from './vehicles.service';

export const VEHICLE_AUTOMATION_QUEUE = 'moffice-vehicles';

@Processor(VEHICLE_AUTOMATION_QUEUE)
export class VehicleAutomationProcessor extends WorkerHost {
  private readonly logger = new Logger(VehicleAutomationProcessor.name);

  constructor(
    @Inject(forwardRef(() => VehiclesService)) private readonly vehiclesService: VehiclesService,
  ) {
    super();
  }

  async process(
    job: Job<{ correlationId?: string; actorUserId?: string }>,
  ): Promise<{ remindersCount: number; notificationsCreated: number }> {
    const res = await this.vehiclesService.runReminderSweep(
      job.data?.correlationId ?? `bullmq-${job.id ?? 'vehicles-sweep'}`,
      job.data?.actorUserId,
    );
    this.logger.debug({ jobId: job.id, ...res }, 'Completed M09 vehicle expiry/maintenance sweep');
    return res;
  }
}

@Injectable()
export class VehicleAutomationSchedulerService implements OnModuleInit {
  private readonly logger = new Logger(VehicleAutomationSchedulerService.name);

  constructor(@InjectQueue(VEHICLE_AUTOMATION_QUEUE) private readonly vehicleQueue: Queue) {}

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV === 'test' || process.env.API_RUNTIME_ROLE === 'api') return;
    try {
      await this.vehicleQueue.upsertJobScheduler(
        'm09-periodic-expiry-maintenance-sweep',
        { every: 30 * 60 * 1000 },
        {
          name: 'periodic-expiry-maintenance-sweep',
          data: { correlationId: 'scheduled-vehicles-sweep' },
          opts: {
            removeOnComplete: true,
            removeOnFail: 25,
          },
        },
      );
    } catch (err) {
      this.logger.warn(
        `Skipping BullMQ periodic M09 schedule registration: ${(err as Error).message}`,
      );
    }
  }
}
