import { Global, Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Global()
@Module({
  controllers: [NotificationsController, SearchController, PreferencesController],
  providers: [NotificationsService, SearchService, PreferencesService],
  exports: [NotificationsService],
})
export class PlatformUiModule {}
