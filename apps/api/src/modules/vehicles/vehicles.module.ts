import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ExportModule } from '../../platform/export/export.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { PlatformUiModule } from '../platform-ui/platform-ui.module';
import {
  VEHICLE_AUTOMATION_QUEUE,
  VehicleAutomationProcessor,
  VehicleAutomationSchedulerService,
} from './vehicle-automation.processor';
import { VehiclesController } from './vehicles.controller';
import { VehiclesDashboardService } from './vehicles-dashboard.service';
import { VehiclesService } from './vehicles.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: VEHICLE_AUTOMATION_QUEUE }),
    PlatformUiModule,
    ExportModule,
    ApprovalsModule,
  ],
  controllers: [VehiclesController],
  providers: [
    VehiclesService,
    VehiclesDashboardService,
    VehicleAutomationProcessor,
    VehicleAutomationSchedulerService,
  ],
  exports: [VehiclesService, VehiclesDashboardService],
})
export class VehiclesModule {}
