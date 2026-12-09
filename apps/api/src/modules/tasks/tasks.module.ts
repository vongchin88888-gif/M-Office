import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module';
import { PlatformUiModule } from '../platform-ui/platform-ui.module';
import {
  TASK_AUTOMATION_QUEUE,
  TaskAutomationProcessor,
  TaskAutomationSchedulerService,
} from './task-automation.processor';
import { TasksController } from './tasks.controller';
import { TasksDashboardService } from './tasks-dashboard.service';
import { TasksService } from './tasks.service';

@Module({
  imports: [
    PlatformUiModule,
    DocumentsModule,
    BullModule.registerQueue({ name: TASK_AUTOMATION_QUEUE }),
  ],
  controllers: [TasksController],
  providers: [
    TasksService,
    TasksDashboardService,
    TaskAutomationProcessor,
    TaskAutomationSchedulerService,
  ],
  exports: [TasksService, TasksDashboardService, TaskAutomationSchedulerService],
})
export class TasksModule {}
