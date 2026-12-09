import { Body, Controller, Get, Inject, Param, Put, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { RequestWithCorrelation } from '../../common/middleware/correlation-id.middleware';
import {
  AllowAnyAuthenticated,
  CurrentUser,
  type AuthContext,
} from '../../platform/security/auth.decorators';
import { PreferencesService } from './preferences.service';

@ApiTags('User Preferences')
@Controller('preferences')
export class PreferencesController {
  constructor(
    @Inject(PreferencesService) private readonly preferencesService: PreferencesService,
  ) {}

  @Get('widgets/:moduleCode')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Get own saved dashboard widget layout preferences for a module' })
  async getWidgets(
    @CurrentUser() auth: AuthContext,
    @Param('moduleCode') moduleCode: string,
    @Req() req: RequestWithCorrelation,
  ) {
    const data = await this.preferencesService.getWidgetPreferences(auth.userId, moduleCode);
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
        appliedScope: 'OWN' as const,
      },
    };
  }

  @Put('widgets/:moduleCode')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Persist own dashboard widget preferences for a module' })
  async saveWidgets(
    @CurrentUser() auth: AuthContext,
    @Param('moduleCode') moduleCode: string,
    @Body() body: unknown,
    @Req() req: RequestWithCorrelation,
  ) {
    const data = await this.preferencesService.saveWidgetPreferences(auth.userId, moduleCode, body);
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
        appliedScope: 'OWN' as const,
      },
    };
  }
}
