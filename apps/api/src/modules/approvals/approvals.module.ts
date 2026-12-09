import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { PlatformUiModule } from '../platform-ui/platform-ui.module';
import {
  APPROVAL_ESCALATION_QUEUE,
  ApprovalEscalationProcessor,
  ApprovalEscalationSchedulerService,
} from './approval-escalation.processor';
import { ApprovalEngineService } from './approval-engine.service';
import { ApprovalsController } from './approvals.controller';
import { ApprovalsDashboardService } from './approvals-dashboard.service';
import { WorkflowManagementService } from './workflow-management.service';

@Module({
  imports: [PlatformUiModule, BullModule.registerQueue({ name: APPROVAL_ESCALATION_QUEUE })],
  controllers: [ApprovalsController],
  providers: [
    ApprovalEngineService,
    WorkflowManagementService,
    ApprovalsDashboardService,
    ApprovalEscalationProcessor,
    ApprovalEscalationSchedulerService,
  ],
  exports: [
    ApprovalEngineService,
    WorkflowManagementService,
    ApprovalsDashboardService,
    ApprovalEscalationSchedulerService,
  ],
})
export class ApprovalsModule {}
