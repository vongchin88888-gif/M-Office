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
import { LeaveDashboardService } from './leave-dashboard.service';
import { LeaveService } from './leave.service';

@ApiTags('Leave Management (M04)')
@ApiBearerAuth()
@Controller('leave')
export class LeaveController {
  constructor(
    @Inject(LeaveService) private readonly leaveService: LeaveService,
    @Inject(LeaveDashboardService) private readonly dashboardService: LeaveDashboardService,
  ) {}

  private meta(req: RequestWithAuth, extra: Record<string, unknown> = {}) {
    return {
      lastUpdatedUtc: new Date().toISOString(),
      timezone: 'Asia/Vientiane' as const,
      correlationId: req.correlationId ?? 'unknown',
      ...extra,
    };
  }

  @Get('dashboard')
  @RequirePermissions('leave:request:view')
  @ApiOperation({ summary: 'Aggregated M04 Leave Dashboard, Balances, Requests & Calendar' })
  async dashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.dashboardService.getDashboard(auth, query);
    return { data: payload, meta: this.meta(req, { appliedScope }) };
  }

  @Get('calendar')
  @RequirePermissions('leave:request:view')
  @ApiOperation({ summary: 'Asia/Vientiane leave calendar entries for team/org visibility' })
  async calendar(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { entries, appliedScope } = await this.dashboardService.getCalendar(auth, query);
    return { data: entries, meta: this.meta(req, { appliedScope }) };
  }

  @Post('export')
  @RequirePermissions('leave:report:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Permission-scoped Leave Report Export (.xlsx / .pdf)' })
  async exportLeave(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.dashboardService.exportLeave(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Get('types')
  @RequireAnyPermissions('leave:request:view', 'leave:request:create', 'leave:policy:manage')
  @ApiOperation({ summary: 'List active leave types' })
  async listTypes(
    @Query('includeInactive') includeInactive: string | undefined,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.listLeaveTypes(includeInactive === 'true');
    return { data, meta: this.meta(req) };
  }

  @Post('types')
  @RequirePermissions('leave:policy:manage')
  @ApiOperation({ summary: 'Create configurable leave type' })
  async createType(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.createLeaveType(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('types/:id')
  @RequirePermissions('leave:policy:manage')
  @ApiOperation({ summary: 'Update leave type rules or quotas' })
  async updateType(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.updateLeaveType(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('policies')
  @RequireAnyPermissions('leave:request:view', 'leave:policy:manage')
  @ApiOperation({ summary: 'List leave entitlement policies' })
  async listPolicies(@Req() req: RequestWithAuth) {
    const data = await this.leaveService.listPolicies();
    return { data, meta: this.meta(req) };
  }

  @Post('policies')
  @RequirePermissions('leave:policy:manage')
  @ApiOperation({ summary: 'Create leave entitlement policy' })
  async createPolicy(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.createPolicy(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Patch('policies/:id')
  @RequirePermissions('leave:policy:manage')
  @ApiOperation({ summary: 'Update leave entitlement policy' })
  async updatePolicy(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.updatePolicy(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('policies/:id/approve')
  @RequirePermissions('leave:policy:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve and activate a configured LHSE leave policy' })
  async approvePolicy(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.approvePolicy(auth, id, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Get('entitlements')
  @RequirePermissions('leave:request:view')
  @ApiOperation({ summary: 'List fiscal-year employee leave entitlements' })
  async listEntitlements(
    @CurrentUser() auth: AuthContext,
    @Query('year') yearRaw: string | undefined,
    @Query('employeeId') employeeId: string | undefined,
    @Query('departmentId') departmentId: string | undefined,
    @Req() req: RequestWithAuth,
  ) {
    const year = yearRaw ? Number(yearRaw) : undefined;
    const data = await this.leaveService.listEntitlements(auth, {
      year: Number.isFinite(year) ? year : undefined,
      employeeId,
      departmentId,
    });
    return { data, meta: this.meta(req) };
  }

  @Post('entitlements')
  @RequirePermissions('leave:policy:manage')
  @ApiOperation({ summary: 'Grant or update employee annual leave entitlement & carryover expiry' })
  async createEntitlement(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.createEntitlement(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('entitlements/expire-sweep')
  @RequirePermissions('leave:policy:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run idempotent entitlement/carryover expiration sweep' })
  async expireSweep(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.expireEntitlementsSweep(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('transactions')
  @RequirePermissions('leave:request:view')
  @ApiOperation({ summary: 'Query immutable leave balance ledger transactions' })
  async listTransactions(
    @CurrentUser() auth: AuthContext,
    @Query('employeeId') employeeId: string | undefined,
    @Query('departmentId') departmentId: string | undefined,
    @Query('limit') limitRaw: string | undefined,
    @Req() req: RequestWithAuth,
  ) {
    const limit = limitRaw ? Number(limitRaw) : undefined;
    const data = await this.leaveService.listTransactions(auth, {
      employeeId,
      departmentId,
      limit: Number.isFinite(limit) ? limit : undefined,
    });
    return { data, meta: this.meta(req) };
  }

  @Get('holiday-calendars')
  @RequirePermissions('leave:request:view')
  @ApiOperation({ summary: 'List configured holiday calendars (Asia/Vientiane)' })
  async listHolidayCalendars(
    @Query('year') yearRaw: string | undefined,
    @Req() req: RequestWithAuth,
  ) {
    const year = yearRaw ? Number(yearRaw) : undefined;
    const data = await this.leaveService.listHolidayCalendars(
      Number.isFinite(year) ? year : undefined,
    );
    return { data, meta: this.meta(req) };
  }

  @Post('holiday-calendars')
  @RequirePermissions('leave:policy:manage')
  @ApiOperation({ summary: 'Create configurable holiday calendar header' })
  async createHolidayCalendar(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.createHolidayCalendar(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('payroll-interface')
  @RequirePermissions('leave:request:view')
  @ApiOperation({ summary: 'Payroll-ready approved leave paid/unpaid breakdown records' })
  async payrollInterface(
    @CurrentUser() auth: AuthContext,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('departmentId') departmentId: string | undefined,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.getPayrollIntegrationRecords(auth, {
      from: from ?? '2026-01-01',
      to: to ?? '2026-12-31',
      departmentId,
    });
    return { data, meta: this.meta(req) };
  }

  @Get('balances')
  @RequirePermissions('leave:request:view')
  @ApiOperation({ summary: 'List scoped employee leave balances for a calendar year' })
  async listBalances(
    @CurrentUser() auth: AuthContext,
    @Query('year') yearRaw: string | undefined,
    @Query('employeeId') employeeId: string | undefined,
    @Query('departmentId') departmentId: string | undefined,
    @Req() req: RequestWithAuth,
  ) {
    const year = yearRaw ? Number(yearRaw) : undefined;
    const data = await this.leaveService.listBalances(auth, {
      year: Number.isFinite(year) ? year : undefined,
      employeeId,
      departmentId,
    });
    return { data, meta: this.meta(req) };
  }

  @Post('balances/initialize')
  @RequirePermissions('leave:policy:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Idempotently initialize annual leave balances for active employees' })
  async initializeBalances(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.initializeYearBalances(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('balances/adjust')
  @RequirePermissions('leave:policy:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Adjust an employee leave balance with immutable ledger entry' })
  async adjustBalance(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.adjustBalance(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Get('requests/:id')
  @RequirePermissions('leave:request:view')
  @ApiOperation({ summary: 'Get detailed leave request with ledger & M07 workflow history' })
  async getRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.getRequestDetail(auth, id);
    return { data, meta: this.meta(req) };
  }

  @Post('requests')
  @RequirePermissions('leave:request:create')
  @ApiOperation({
    summary: 'Create and optionally submit leave request (reserves balance & starts M07 workflow)',
  })
  async createRequest(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.createLeaveRequest(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('requests/:id')
  @RequirePermissions('leave:request:create')
  @ApiOperation({ summary: 'Update draft/returned leave request and optionally submit' })
  async updateRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.updateOrResubmitRequest(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
      false,
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/submit')
  @RequirePermissions('leave:request:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit or resubmit leave request into M07 workflow' })
  async submitRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.updateOrResubmitRequest(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
      true,
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/decide')
  @RequireAnyPermissions('leave:request:approve', 'leave:request:reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve, reject, or return a pending leave request via M07 workflow' })
  async decideRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.decideRequest(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/cancel')
  @RequireAnyPermissions('leave:request:cancel', 'leave:request:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel leave request and release or reverse leave balance ledger' })
  async cancelRequest(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.cancelRequest(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/cancel-request')
  @RequireAnyPermissions('leave:request:cancel', 'leave:request:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit cancellation request workflow for an approved leave request' })
  async requestCancellation(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.leaveService.requestCancellation(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('requests/:id/attachments/:fileId')
  @RequirePermissions('leave:request:view')
  @ApiOperation({ summary: 'Download authorized leave request attachment' })
  async downloadAttachment(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Res() res: Response,
  ) {
    const file = await this.leaveService.downloadAttachment(auth, id, fileId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(file.fileName)}"`,
    );
    res.send(file.buffer);
  }
}
