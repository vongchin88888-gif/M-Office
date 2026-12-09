import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { BackupService } from './backup.service';
import { SecurityController } from './security.controller';
import { SecurityService } from './security.service';

@Module({
  imports: [AttendanceModule],
  controllers: [SecurityController],
  providers: [SecurityService, BackupService],
  exports: [SecurityService, BackupService],
})
export class SecurityModule {}
