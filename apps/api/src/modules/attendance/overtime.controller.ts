import {
  Body,
  Controller,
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
import type { Response } from 'express';
import {
  CurrentUser,
  RequireAnyPermissions,
  RequirePermissions,
  type AuthContext,
  type RequestWithAuth,
} from '../../platform/security/auth.decorators';
import { OvertimeService } from './overtime.service';

@ApiTags('Overtime Management (M03)')
@ApiBearerAuth()
@Controller('overtime')
export class OvertimeController {
  constructor(@Inject(OvertimeService) private readonly overtimeService: OvertimeService) {}

  private meta(req: RequestWithAuth, extra: Record<string, unknown> = {}) {
    return {
      lastUpdatedUtc: new Date().toISOString(),
      timezone: 'Asia/Vientiane' as const,
      correlationId: req.correlationId ?? 'unknown',
      ...extra,
    };
  }

  @Get('dashboard')
  @RequirePermissions('overtime:request:view')
  @ApiOperation({ summary: 'Aggregated Overtime Dashboard, charts, and request list' })
  async dashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.overtimeService.getDashboard(auth, query);
    return { data: payload, meta: this.meta(req, { appliedScope }) };
  }

  @Post('export')
  @RequirePermissions('overtime:report:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export overtime records and verified hours (.xlsx / .pdf)' })
  async exportOvertime(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.overtimeService.exportOvertime(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Get('payroll-interface')
  @RequirePermissions('overtime:request:view')
  @ApiOperation({
    summary: 'Payroll integration payload for approved overtime minutes (no hardcoded multipliers)',
  })
  async payrollInterface(
    @CurrentUser() auth: AuthContext,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('departmentId') departmentId: string | undefined,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.overtimeService.getPayrollIntegrationRecords(auth, {
      from,
      to,
      departmentId,
    });
    return { data, meta: this.meta(req) };
  }

  @Get('requests/:id')
  @RequirePermissions('overtime:request:view')
  @ApiOperation({ summary: 'Get overtime request detail' })
  async getRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.overtimeService.getRequestDetail(auth, id);
    return { data, meta: this.meta(req) };
  }

  @Post('requests')
  @RequirePermissions('overtime:request:create')
  @ApiOperation({ summary: 'Create and optionally submit overtime request into M07 workflow' })
  async createRequest(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.overtimeService.createOvertimeRequest(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('requests/:id')
  @RequirePermissions('overtime:request:create')
  @ApiOperation({ summary: 'Update draft/returned overtime request and optionally submit' })
  async updateRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.overtimeService.updateOrResubmit(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
      false,
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/submit')
  @RequirePermissions('overtime:request:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit or resubmit overtime request into M07 workflow' })
  async submitRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.overtimeService.updateOrResubmit(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
      true,
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/decide')
  @RequireAnyPermissions('overtime:request:approve', 'overtime:request:reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve, reject, or return overtime request via M07 workflow' })
  async decideRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.overtimeService.decideRequest(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/verify-actual')
  @RequirePermissions('overtime:request:approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify approved overtime against actual attendance punch evidence' })
  async verifyActual(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.overtimeService.verifyActualOvertime(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/cancel')
  @RequirePermissions('overtime:request:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel overtime request' })
  async cancelRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.overtimeService.cancelRequest(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }
}
