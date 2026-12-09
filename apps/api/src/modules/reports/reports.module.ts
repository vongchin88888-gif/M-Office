import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ExportModule } from '../../platform/export/export.module';
import { StorageModule } from '../../platform/storage/storage.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { DocumentsModule } from '../documents/documents.module';
import { HrModule } from '../hr/hr.module';
import { LeaveModule } from '../leave/leave.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { SecurityModule } from '../security/security.module';
import { TasksModule } from '../tasks/tasks.module';
import { VehiclesModule } from '../vehicles/vehicles.module';
import { ReportsController } from './reports.controller';
import { ReportsDataService } from './reports-data.service';
import { ReportsProcessor, ReportsSchedulerService } from './reports.processor';
import { REPORTS_QUEUE_NAME, ReportsService } from './reports.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: REPORTS_QUEUE_NAME }),
    ExportModule,
    StorageModule,
    HrModule,
    LeaveModule,
    AttendanceModule,
    DocumentsModule,
    TasksModule,
    ApprovalsModule,
    VehiclesModule,
    MeetingsModule,
    SecurityModule,
  ],
  controllers: [ReportsController],
  providers: [ReportsDataService, ReportsService, ReportsProcessor, ReportsSchedulerService],
  exports: [ReportsService],
})
export class ReportsModule {}
