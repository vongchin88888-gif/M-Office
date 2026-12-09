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
import { VehiclesDashboardService } from './vehicles-dashboard.service';
import { VehiclesService } from './vehicles.service';

@ApiTags('Vehicle Management (M09)')
@ApiBearerAuth()
@Controller('vehicles')
export class VehiclesController {
  constructor(
    @Inject(VehiclesService) private readonly vehiclesService: VehiclesService,
    @Inject(VehiclesDashboardService)
    private readonly dashboardService: VehiclesDashboardService,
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
  @RequirePermissions('vehicles:fleet:view')
  @ApiOperation({ summary: 'Aggregated M09 Vehicle Fleet, Trips, Fuel, Maintenance & Calendar' })
  async dashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.dashboardService.getDashboard(auth, query);
    return { data: payload, meta: this.meta(req, { appliedScope }) };
  }

  @Post('export')
  @RequirePermissions('vehicles:report:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export scoped vehicle bookings, trips & fuel usage (.xlsx / .pdf)' })
  async exportVehicles(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.dashboardService.exportVehicles(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Get('availability')
  @RequireAnyPermissions('vehicles:fleet:view', 'vehicles:booking:create')
  @ApiOperation({
    summary: 'Check fleet vehicles, drivers, and reserved intervals (Asia/Vientiane)',
  })
  async availability(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.getAvailability(auth, query);
    return { data, meta: this.meta(req) };
  }

  @Get('drivers/list')
  @RequireAnyPermissions('vehicles:fleet:view', 'vehicles:fleet:assign', 'vehicles:fleet:manage')
  @ApiOperation({ summary: 'List registered fleet drivers' })
  async listDrivers(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.vehiclesService.listDrivers(auth);
    return { data, meta: this.meta(req) };
  }

  @Post('drivers')
  @RequirePermissions('vehicles:fleet:manage')
  @ApiOperation({ summary: 'Register a fleet driver profile linked to an employee' })
  async createDriver(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.createDriver(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('drivers/:id')
  @RequirePermissions('vehicles:fleet:manage')
  @ApiOperation({ summary: 'Update driver availability or license details' })
  async updateDriver(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.updateDriver(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('requests')
  @RequirePermissions('vehicles:fleet:view')
  @ApiOperation({ summary: 'List scoped vehicle booking requests' })
  async listRequests(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.dashboardService.getDashboard(auth, query);
    return {
      data: payload.bookings.items,
      meta: this.meta(req, {
        appliedScope,
        page: payload.bookings.page,
        pageSize: payload.bookings.pageSize,
        total: payload.bookings.total,
      }),
    };
  }

  @Post('requests')
  @RequirePermissions('vehicles:booking:create')
  @ApiOperation({
    summary: 'Create & submit vehicle booking request with conflict locking & M07 workflow',
  })
  async createBooking(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.createBooking(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('requests/:id')
  @RequirePermissions('vehicles:booking:update')
  @ApiOperation({ summary: 'Update draft or returned vehicle booking request' })
  async updateBooking(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.updateBooking(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/assign')
  @RequireAnyPermissions('vehicles:fleet:assign', 'vehicles:fleet:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Assign vehicle and driver with transactional conflict protection' })
  async assignBooking(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.assignBooking(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/resubmit')
  @RequirePermissions('vehicles:booking:update')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resubmit a returned or draft vehicle booking request to M07' })
  async resubmitBooking(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.resubmitBooking(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/cancel')
  @RequirePermissions('vehicles:booking:cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel vehicle booking and sync M07 workflow' })
  async cancelBooking(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.cancelBooking(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/dispatch')
  @RequireAnyPermissions('vehicles:fleet:assign', 'vehicles:fleet:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dispatch approved vehicle with starting odometer check' })
  async dispatchBooking(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.dispatchBooking(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('requests/:id/return')
  @RequireAnyPermissions('vehicles:fleet:assign', 'vehicles:fleet:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Complete vehicle return, record closing odometer, mileage & optional fuel',
  })
  async returnBooking(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.returnBooking(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('fuel')
  @RequireAnyPermissions('vehicles:fleet:assign', 'vehicles:fleet:manage')
  @ApiOperation({ summary: 'Record vehicle refuel log and update odometer if higher' })
  async createFuelLog(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.createFuelLog(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('maintenance')
  @RequirePermissions('vehicles:fleet:manage')
  @ApiOperation({ summary: 'Schedule or record vehicle maintenance & repair expense' })
  async createMaintenanceLog(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.createMaintenanceLog(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('maintenance/:id')
  @RequirePermissions('vehicles:fleet:manage')
  @ApiOperation({
    summary: 'Update vehicle maintenance status, completion, and vehicle availability',
  })
  async updateMaintenanceLog(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.updateMaintenanceLog(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('reminders/sweep')
  @RequireAnyPermissions('vehicles:fleet:assign', 'vehicles:fleet:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sweep registration, insurance, inspection, license & maintenance reminders',
  })
  async sweepReminders(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.vehiclesService.runReminderSweep(
      req.correlationId ?? 'unknown',
      auth.userId,
    );
    return { data, meta: this.meta(req) };
  }

  @Get()
  @RequireAnyPermissions('vehicles:fleet:view', 'vehicles:booking:create')
  @ApiOperation({ summary: 'List registered fleet vehicles' })
  async listVehicles(@Req() req: RequestWithAuth) {
    const data = await this.vehiclesService.listVehicles();
    return { data, meta: this.meta(req) };
  }

  @Post()
  @RequirePermissions('vehicles:fleet:manage')
  @ApiOperation({ summary: 'Register a new fleet vehicle' })
  async createVehicle(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.createVehicle(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get(':id')
  @RequirePermissions('vehicles:fleet:view')
  @ApiOperation({
    summary: 'Get detailed vehicle profile, trip history, fuel, maintenance & alerts',
  })
  async getVehicleDetail(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.dashboardService.getVehicleDetail(auth, id);
    return { data, meta: this.meta(req) };
  }

  @Patch(':id')
  @RequirePermissions('vehicles:fleet:manage')
  @ApiOperation({ summary: 'Update fleet vehicle metadata, expiry dates, or status' })
  async updateVehicle(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.vehiclesService.updateVehicle(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }
}
