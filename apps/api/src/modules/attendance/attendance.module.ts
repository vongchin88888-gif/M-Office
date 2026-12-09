import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { LeaveModule } from '../leave/leave.module';
import { PlatformUiModule } from '../platform-ui/platform-ui.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceDeviceController } from './attendance-device.controller';
import { AttendanceDeviceService } from './attendance-device.service';
import { AttendanceImportService } from './attendance-import.service';
import { AttendanceScheduleService } from './attendance-schedule.service';
import { AttendanceService } from './attendance.service';
import { DefaultApprovedLeaveAdapter } from './default-leave.adapter';
import { DeviceIntegrationController } from './device-integration.controller';
import { DeviceIntegrationService } from './device-integration.service';
import { APPROVED_LEAVE_INTEGRATION } from './interfaces/approved-leave.port';
import { OvertimeController } from './overtime.controller';
import { OvertimeService } from './overtime.service';

@Module({
  imports: [PlatformUiModule, ApprovalsModule, LeaveModule],
  controllers: [
    AttendanceController,
    OvertimeController,
    AttendanceDeviceController,
    DeviceIntegrationController,
  ],
  providers: [
    AttendanceScheduleService,
    DefaultApprovedLeaveAdapter,
    {
      provide: APPROVED_LEAVE_INTEGRATION,
      useExisting: DefaultApprovedLeaveAdapter,
    },
    AttendanceService,
    OvertimeService,
    AttendanceImportService,
    DeviceIntegrationService,
    AttendanceDeviceService,
  ],
  exports: [
    AttendanceService,
    OvertimeService,
    AttendanceScheduleService,
    DeviceIntegrationService,
    AttendanceDeviceService,
    DefaultApprovedLeaveAdapter,
    APPROVED_LEAVE_INTEGRATION,
  ],
})
export class AttendanceModule {}
