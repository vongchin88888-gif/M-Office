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
  RequirePermissions,
  type AuthContext,
  type RequestWithAuth,
} from '../../platform/security/auth.decorators';
import { AttendanceImportService } from './attendance-import.service';
import { AttendanceScheduleService } from './attendance-schedule.service';
import { AttendanceService } from './attendance.service';

@ApiTags('Attendance Management (M03)')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceController {
  constructor(
    @Inject(AttendanceService) private readonly attendanceService: AttendanceService,
    @Inject(AttendanceScheduleService) private readonly scheduleService: AttendanceScheduleService,
    @Inject(AttendanceImportService) private readonly importService: AttendanceImportService,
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
  @RequirePermissions('attendance:record:view')
  @ApiOperation({ summary: 'Server-side aggregated Attendance Dashboard & daily list' })
  async dashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.attendanceService.getDashboard(auth, query);
    return { data: payload, meta: this.meta(req, { appliedScope }) };
  }

  @Post('export')
  @RequirePermissions('attendance:record:export')
  @ApiOperation({ summary: 'Permission-aware Excel/PDF export for scoped daily attendance' })
  async exportAttendance(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.attendanceService.exportAttendance(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Post('punches')
  @RequirePermissions('attendance:record:view')
  @ApiOperation({ summary: 'Record immutable raw check-in or check-out punch (UTC)' })
  async recordPunch(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.attendanceService.recordPunch(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('process')
  @RequirePermissions('attendance:schedule:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Process daily attendance across date range and departments' })
  async processDaily(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.attendanceService.processDailyEndpoint(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('timesheets')
  @RequirePermissions('attendance:record:view')
  @ApiOperation({ summary: 'Get Daily / Weekly / Monthly employee timesheet & raw punches' })
  async timesheet(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.attendanceService.getTimesheet(auth, query);
    return { data, meta: this.meta(req) };
  }

  // Work Schedules, Shifts, Employee Shift Assignments, Holidays
  @Get('schedules')
  @RequirePermissions('attendance:record:view')
  @ApiOperation({ summary: 'List configurable work schedules' })
  async listSchedules(@Req() req: RequestWithAuth) {
    const data = await this.scheduleService.listSchedules();
    return { data, meta: this.meta(req) };
  }

  @Post('schedules')
  @RequirePermissions('attendance:schedule:manage')
  @ApiOperation({ summary: 'Create configurable work schedule' })
  async createSchedule(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.scheduleService.createSchedule(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('schedules/:id')
  @RequirePermissions('attendance:schedule:manage')
  @ApiOperation({ summary: 'Update work schedule rules and evaluation cutoff' })
  async updateSchedule(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.scheduleService.updateSchedule(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('shifts')
  @RequirePermissions('attendance:record:view')
  @ApiOperation({ summary: 'List shifts including break windows and overnight definitions' })
  async listShifts(@Req() req: RequestWithAuth) {
    const data = await this.scheduleService.listShifts();
    return { data, meta: this.meta(req) };
  }

  @Post('shifts')
  @RequirePermissions('attendance:schedule:manage')
  @ApiOperation({ summary: 'Create configurable day or overnight shift' })
  async createShift(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.scheduleService.createShift(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Patch('shifts/:id')
  @RequirePermissions('attendance:schedule:manage')
  @ApiOperation({ summary: 'Update shift hours, grace, breaks, or OT rules' })
  async updateShift(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.scheduleService.updateShift(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('employee-shifts')
  @RequirePermissions('attendance:schedule:manage')
  @ApiOperation({ summary: 'List effective-dated employee shift assignments' })
  async listEmployeeShifts(
    @Query('employeeId') employeeId: string | undefined,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.scheduleService.listEmployeeShifts(employeeId);
    return { data, meta: this.meta(req) };
  }

  @Post('employee-shifts')
  @RequirePermissions('attendance:schedule:manage')
  @ApiOperation({ summary: 'Assign work schedule and shift to an employee' })
  async assignEmployeeShift(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.scheduleService.assignEmployeeShift(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('employee-shifts/bulk-department')
  @RequirePermissions('attendance:schedule:manage')
  @ApiOperation({
    summary: 'Bulk assign schedule and shift to all active employees in a department',
  })
  async bulkAssignDepartment(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.scheduleService.bulkAssignDepartmentShift(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('holidays')
  @RequirePermissions('attendance:record:view')
  @ApiOperation({ summary: 'List national, organization, and department holidays' })
  async listHolidays(@Query('year') year: string | undefined, @Req() req: RequestWithAuth) {
    const parsedYear = year && /^\d{4}$/.test(year) ? Number(year) : undefined;
    const data = await this.scheduleService.listHolidays(parsedYear);
    return { data, meta: this.meta(req) };
  }

  @Post('holidays')
  @RequirePermissions('attendance:schedule:manage')
  @ApiOperation({ summary: 'Create holiday calendar record' })
  async createHoliday(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.scheduleService.createHoliday(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('holidays/:id')
  @RequirePermissions('attendance:schedule:manage')
  @ApiOperation({ summary: 'Update holiday record' })
  async updateHoliday(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.scheduleService.updateHoliday(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  // Corrections & Business Trip Workflow
  @Get('corrections')
  @RequirePermissions('attendance:record:view')
  @ApiOperation({ summary: 'List scoped attendance corrections and business-trip requests' })
  async listCorrections(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.attendanceService.listCorrections(auth, query);
    return { data, meta: this.meta(req) };
  }

  @Post('corrections')
  @RequirePermissions('attendance:correction:create')
  @ApiOperation({ summary: 'Submit attendance correction or business-trip request' })
  async createCorrection(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.attendanceService.createCorrection(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('corrections/:id/approve')
  @RequirePermissions('attendance:correction:approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve correction/business trip and recalculate attendance daily' })
  async approveCorrection(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.attendanceService.approveCorrection(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('corrections/:id/reject')
  @RequirePermissions('attendance:correction:reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject attendance correction request' })
  async rejectCorrection(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.attendanceService.rejectCorrection(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('corrections/:id/cancel')
  @RequirePermissions('attendance:correction:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel own pending correction request' })
  async cancelCorrection(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.attendanceService.cancelCorrection(
      auth,
      id,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  // Manual CSV/Excel Import
  @Get('import/template')
  @RequirePermissions('attendance:import:manage')
  @ApiOperation({ summary: 'Download CSV or Excel manual attendance import template' })
  async downloadImportTemplate(@Query('format') format: string | undefined, @Res() res: Response) {
    const chosenFormat = format === 'csv' ? 'csv' : 'xlsx';
    const file = await this.importService.generateTemplate(chosenFormat);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Post('import/preview')
  @RequirePermissions('attendance:import:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview & validate uploaded CSV/Excel raw attendance logs' })
  async previewImport(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.importService.previewImport(auth, body);
    return { data, meta: this.meta(req) };
  }

  @Post('import/commit')
  @RequirePermissions('attendance:import:manage')
  @ApiOperation({ summary: 'Atomically insert immutable raw logs and process daily attendance' })
  async commitImport(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.importService.commitImport(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }
}
