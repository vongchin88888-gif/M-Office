import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module';
import { PlatformUiModule } from '../platform-ui/platform-ui.module';
import { DefaultSignatureMalwareScanner } from './default-malware-scanner.adapter';
import { DocumentNumberingService } from './document-numbering.service';
import { DocumentsController } from './documents.controller';
import { DocumentsDashboardService } from './documents-dashboard.service';
import { DocumentsService } from './documents.service';
import { MALWARE_SCANNER_PORT } from './interfaces/malware-scanner.port';

@Module({
  imports: [PlatformUiModule, ApprovalsModule],
  controllers: [DocumentsController],
  providers: [
    DocumentNumberingService,
    DefaultSignatureMalwareScanner,
    {
      provide: MALWARE_SCANNER_PORT,
      useExisting: DefaultSignatureMalwareScanner,
    },
    DocumentsService,
    DocumentsDashboardService,
  ],
  exports: [
    DocumentsService,
    DocumentsDashboardService,
    DocumentNumberingService,
    MALWARE_SCANNER_PORT,
  ],
})
export class DocumentsModule {}
