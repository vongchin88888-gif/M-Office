import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  CurrentUser,
  RequireAnyPermissions,
  type AuthContext,
  type RequestWithAuth,
} from '../../platform/security/auth.decorators';
import { MasterDashboardService } from './master-dashboard.service';

@ApiTags('Enterprise Master Dashboard (M01)')
@ApiBearerAuth()
@Controller('master-dashboard')
export class MasterDashboardController {
  constructor(
    @Inject(MasterDashboardService) private readonly masterDashboardService: MasterDashboardService,
  ) {}

  @Get('dashboard')
  @RequireAnyPermissions('master:dashboard:view', 'ess:self:view')
  @ApiOperation({
    summary: 'Get Enterprise Master Dashboard (M01) with strict role and scope isolation',
  })
  async getDashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { appliedScope, payload } = await this.masterDashboardService.getDashboard(
      auth,
      query,
      req.correlationId ?? 'unknown',
    );
    return {
      data: payload,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane' as const,
        correlationId: req.correlationId ?? 'unknown',
        appliedScope,
      },
    };
  }

  @Post('export')
  @RequireAnyPermissions('master:dashboard:export', 'ess:report:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export Master Dashboard summary & operational feed (.xlsx / .pdf)' })
  async exportSummary(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.masterDashboardService.exportSummary(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.buffer);
  }
}
