import { Module } from '@nestjs/common';
import { HrController } from './hr.controller';
import { HrImportService } from './hr-import.service';
import { HrOrgService } from './hr-org.service';
import { HrService } from './hr.service';

@Module({
  controllers: [HrController],
  providers: [HrService, HrOrgService, HrImportService],
  exports: [HrService, HrOrgService],
})
export class HrModule {}
