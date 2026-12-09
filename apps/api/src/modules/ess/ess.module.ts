import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { DocumentsModule } from '../documents/documents.module';
import { HrModule } from '../hr/hr.module';
import { LeaveModule } from '../leave/leave.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { PlatformUiModule } from '../platform-ui/platform-ui.module';
import { TasksModule } from '../tasks/tasks.module';
import { VehiclesModule } from '../vehicles/vehicles.module';
import { EssController } from './ess.controller';
import { EssService } from './ess.service';

@Module({
  imports: [
    PlatformUiModule,
    HrModule,
    LeaveModule,
    AttendanceModule,
    TasksModule,
    DocumentsModule,
    VehiclesModule,
    MeetingsModule,
    ApprovalsModule,
  ],
  controllers: [EssController],
  providers: [EssService],
  exports: [EssService],
})
export class EssModule {}
