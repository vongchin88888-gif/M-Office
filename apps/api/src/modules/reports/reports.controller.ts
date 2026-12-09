import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Locale } from '@moffice/types';
import type { Response } from 'express';
import {
  CurrentUser,
  RequirePermissions,
  type AuthContext,
  type RequestWithAuth,
} from '../../platform/security/auth.decorators';
import { ReportsService } from './reports.service';

@ApiTags('Reports and Analytics Center (M13)')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reportsService: ReportsService) {}

  private meta(req: RequestWithAuth, extra: Record<string, unknown> = {}) {
    return {
      lastUpdatedUtc: new Date().toISOString(),
      timezone: 'Asia/Vientiane' as const,
      correlationId: req.correlationId ?? 'unknown',
      ...extra,
    };
  }

  @Get('dashboard')
  @RequirePermissions('reports:analytics:view')
  @ApiOperation({
    summary: 'Get M13 Reports & Analytics Center templates, usage KPIs, jobs & schedules',
  })
  async getDashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { appliedScope, payload } = await this.reportsService.getDashboard(auth, query);
    return { data: payload, meta: this.meta(req, { appliedScope }) };
  }

  @Post('preview')
  @RequirePermissions('reports:analytics:view')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Execute RBAC-scoped interactive report preview with configurable columns, grouping, sorting & verified DB totals',
  })
  async previewReport(
    @CurrentUser() auth: AuthContext,
    @Body() body: Record<string, unknown>,
    @Query('locale') queryLocale: string | undefined,
    @Req() req: RequestWithAuth,
  ) {
    const rawLoc = typeof body?.locale === 'string' ? body.locale : queryLocale;
    const locale: Locale = rawLoc === 'en' ? 'en' : 'lo';
    const data = await this.reportsService.previewReport(
      auth,
      body,
      locale,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req, { appliedScope: data.appliedScope }) };
  }

  @Post('export')
  @RequirePermissions('reports:analytics:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Generate & stream protected Excel (.xlsx) or embedded Lao-font PDF (.pdf) report immediately',
  })
  async exportSync(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.reportsService.exportSync(auth, body, req.correlationId ?? 'unknown');
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.buffer);
  }

  @Post('run')
  @RequirePermissions('reports:analytics:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Queue background report export job (BullMQ) or run synchronously based on mode',
  })
  async runReportJob(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.reportsService.queueOrRunReportJob(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('jobs/:id')
  @RequirePermissions('reports:analytics:view')
  @ApiOperation({ summary: 'Get report export job status and metadata' })
  async getJob(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.reportsService.getJobById(auth, id);
    return { data, meta: this.meta(req) };
  }

  @Get('jobs/:id/download')
  @RequirePermissions('reports:analytics:export')
  @ApiOperation({ summary: 'Download completed private report export file (.xlsx / .pdf)' })
  async downloadJob(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const file = await this.reportsService.downloadJobArtifact(auth, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.buffer);
  }

  @Post('jobs/:id/retry')
  @RequirePermissions('reports:analytics:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retry a failed report export job' })
  async retryJob(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.reportsService.retryJob(auth, id, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('schedules')
  @RequirePermissions('reports:analytics:schedule')
  @ApiOperation({
    summary: 'Create an authorized scheduled report delivery with recipient permission validation',
  })
  async createSchedule(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.reportsService.createSchedule(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('schedules/:id')
  @RequirePermissions('reports:analytics:schedule')
  @ApiOperation({ summary: 'Update or toggle active state of a report schedule' })
  async updateSchedule(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.reportsService.updateSchedule(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Delete('schedules/:id')
  @RequirePermissions('reports:analytics:schedule')
  @ApiOperation({ summary: 'Soft-delete an authorized report schedule' })
  async deleteSchedule(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.reportsService.deleteSchedule(auth, id, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('schedules/:id/run-now')
  @RequirePermissions('reports:analytics:schedule')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Trigger immediate authorized execution & recipient delivery for a report schedule',
  })
  async runScheduleNow(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.reportsService.runScheduleNow(auth, id, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }
}
