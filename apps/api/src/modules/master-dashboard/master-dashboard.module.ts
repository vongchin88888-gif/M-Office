import { Module } from '@nestjs/common';
import { ExportModule } from '../../platform/export/export.module';
import { StorageModule } from '../../platform/storage/storage.module';
import { AdminModule } from '../admin/admin.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { DocumentsModule } from '../documents/documents.module';
import { HrModule } from '../hr/hr.module';
import { LeaveModule } from '../leave/leave.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { SecurityModule } from '../security/security.module';
import { TasksModule } from '../tasks/tasks.module';
import { VehiclesModule } from '../vehicles/vehicles.module';
import { MasterDashboardController } from './master-dashboard.controller';
import { MasterDashboardService } from './master-dashboard.service';

@Module({
  imports: [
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
    AdminModule,
  ],
  controllers: [MasterDashboardController],
  providers: [MasterDashboardService],
  exports: [MasterDashboardService],
})
export class MasterDashboardModule {}
