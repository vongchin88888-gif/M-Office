import { Module } from '@nestjs/common';
import { ExportModule } from '../../platform/export/export.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { PlatformUiModule } from '../platform-ui/platform-ui.module';
import { LeaveController } from './leave.controller';
import { LeaveDashboardService } from './leave-dashboard.service';
import { LeaveService } from './leave.service';

@Module({
  imports: [PlatformUiModule, ExportModule, ApprovalsModule],
  controllers: [LeaveController],
  providers: [LeaveService, LeaveDashboardService],
  exports: [LeaveService, LeaveDashboardService],
})
export class LeaveModule {}
