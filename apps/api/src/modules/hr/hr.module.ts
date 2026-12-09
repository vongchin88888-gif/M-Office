import { Module } from '@nestjs/common';
import { ExportModule } from '../../platform/export/export.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { PlatformUiModule } from '../platform-ui/platform-ui.module';
import { HrController } from './hr.controller';
import { HrImportService } from './hr-import.service';
import { HrKpiService } from './hr-kpi.service';
import { HrOrgService } from './hr-org.service';
import { HrService } from './hr.service';

@Module({
  imports: [PlatformUiModule, ExportModule, ApprovalsModule],
  controllers: [HrController],
  providers: [HrService, HrOrgService, HrImportService, HrKpiService],
  exports: [HrService, HrOrgService, HrKpiService],
})
export class HrModule {}
