import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  AllowAnyAuthenticated,
  CurrentUser,
  RequirePermissions,
  type AuthContext,
  type RequestWithAuth,
} from '../../platform/security/auth.decorators';
import { EssService } from './ess.service';

@ApiTags('Employee Self-Service Portal (M12)')
@ApiBearerAuth()
@Controller('ess')
export class EssController {
  constructor(@Inject(EssService) private readonly essService: EssService) {}

  private meta(req: RequestWithAuth, extra: Record<string, unknown> = {}) {
    return {
      lastUpdatedUtc: new Date().toISOString(),
      timezone: 'Asia/Vientiane' as const,
      correlationId: req.correlationId ?? 'unknown',
      appliedScope: 'OWN' as const,
      ...extra,
    };
  }

  @Get('dashboard')
  @RequirePermissions('ess:self:view')
  @ApiOperation({
    summary: 'Personal ESS Dashboard strictly scoped to caller OWN employee/user records',
  })
  async dashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.essService.getDashboard(auth, query, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('export')
  @RequirePermissions('ess:report:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export personal OWN-scoped ESS activity statement (Excel / PDF)' })
  async exportStatement(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.essService.exportPersonalStatement(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Get('profile')
  @RequirePermissions('ess:self:view')
  @ApiOperation({
    summary: 'Get own read-only HR profile dossier & profile change request history',
  })
  async profile(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.essService.getProfile(auth, query, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Get('profile-requests')
  @RequirePermissions('ess:self:view')
  @ApiOperation({
    summary: 'List own profile change requests (or HR review queue when authorized)',
  })
  async listProfileRequests(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.essService.listProfileRequests(
      auth,
      query,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('profile-requests')
  @RequirePermissions('ess:profile:request')
  @ApiOperation({
    summary:
      'Submit profile correction request via M07 approval without directly altering HR fields',
  })
  async createProfileRequest(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.essService.createProfileRequest(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('profile-requests/:id/cancel')
  @RequirePermissions('ess:profile:request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel own pending/returned profile correction request' })
  async cancelProfileRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.essService.cancelProfileRequest(
      auth,
      id,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('profile-requests/:id/review')
  @RequirePermissions('ess:profile:review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'HR / authorized manager review & atomic application of approved profile correction',
  })
  async reviewProfileRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.essService.reviewProfileRequest(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req, { appliedScope: 'DEPARTMENT' }) };
  }

  @Get('approvals')
  @RequirePermissions('approvals:workflow:view')
  @ApiOperation({ summary: 'Get own approval inbox & submitted workflows when authorized' })
  async ownApprovals(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.essService.getOwnApprovals(auth, query, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Get('preferences')
  @AllowAnyAuthenticated()
  @ApiOperation({
    summary: 'Get authenticated user persisted language, theme, and alert preferences',
  })
  async getPreferences(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.essService.getUserPreferences(auth);
    return { data, meta: this.meta(req) };
  }

  @Put('preferences')
  @AllowAnyAuthenticated()
  @ApiOperation({
    summary: 'Persist user language (lo/en), theme, default ESS tab & notifications',
  })
  async updatePreferences(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.essService.updateUserPreferences(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }
}
