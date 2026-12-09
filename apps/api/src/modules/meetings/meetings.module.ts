import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { PlatformUiModule } from '../platform-ui/platform-ui.module';
import { TasksModule } from '../tasks/tasks.module';
import { MeetingsController } from './meetings.controller';
import { MeetingsDashboardService } from './meetings-dashboard.service';
import { MeetingsService } from './meetings.service';

@Module({
  imports: [PlatformUiModule, ApprovalsModule, TasksModule],
  controllers: [MeetingsController],
  providers: [MeetingsService, MeetingsDashboardService],
  exports: [MeetingsService, MeetingsDashboardService],
})
export class MeetingsModule {}
