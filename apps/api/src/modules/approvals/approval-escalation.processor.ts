import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { ApprovalEngineService } from './approval-engine.service';

export const APPROVAL_ESCALATION_QUEUE = 'moffice-approvals';

@Processor(APPROVAL_ESCALATION_QUEUE)
export class ApprovalEscalationProcessor extends WorkerHost {
  private readonly logger = new Logger(ApprovalEscalationProcessor.name);

  constructor(
    @Inject(ApprovalEngineService) private readonly approvalEngine: ApprovalEngineService,
  ) {
    super();
  }

  async process(
    job: Job<{ correlationId?: string; actorUserId?: string }>,
  ): Promise<{ remindedCount: number; escalatedCount: number }> {
    const res = await this.approvalEngine.runSlaEscalationSweep(
      job.data?.correlationId ?? `bullmq-${job.id ?? 'sweep'}`,
      job.data?.actorUserId,
    );
    this.logger.debug({ jobId: job.id, ...res }, 'Completed approval SLA sweep job');
    return res;
  }
}

@Injectable()
export class ApprovalEscalationSchedulerService {
  constructor(@InjectQueue(APPROVAL_ESCALATION_QUEUE) private readonly approvalQueue: Queue) {}

  async enqueueSweep(correlationId: string, actorUserId?: string): Promise<string> {
    const job = await this.approvalQueue.add('sla-sweep', {
      correlationId,
      actorUserId,
    });
    return String(job.id ?? correlationId);
  }
}
