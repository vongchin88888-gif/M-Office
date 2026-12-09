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
import type { Response } from 'express';
import {
  CurrentUser,
  RequirePermissions,
  type AuthContext,
  type RequestWithAuth,
} from '../../platform/security/auth.decorators';
import { AttendanceDeviceService } from './attendance-device.service';

@ApiTags('Attendance Devices (ZKTeco K50 & Gateway)')
@ApiBearerAuth()
@Controller('attendance/devices')
export class AttendanceDeviceController {
  constructor(
    @Inject(AttendanceDeviceService) private readonly deviceService: AttendanceDeviceService,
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
  @RequirePermissions('attendance:device:view')
  @ApiOperation({
    summary:
      'Device Fleet Dashboard: health, last sync, imported logs, offline queue, failed events, and unmapped quarantine',
  })
  async getDashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.getDashboard(auth, query);
    return { data, meta: this.meta(req) };
  }

  @Post('export')
  @RequirePermissions('attendance:device:view')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export biometric device fleet and sync summary (.xlsx / .pdf)' })
  async exportReport(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.deviceService.exportDeviceReport(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Post()
  @RequirePermissions('attendance:device:manage')
  @ApiOperation({
    summary:
      'Register configurable attendance terminal (generates device credentials, enforces private IP policy)',
  })
  async createDevice(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.createDevice(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Patch(':id')
  @RequirePermissions('attendance:device:manage')
  @ApiOperation({
    summary: 'Update device polling, reconciliation, drift, or private network config',
  })
  async updateDevice(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.updateDevice(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/rotate-credentials')
  @RequirePermissions('attendance:device:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate per-device API key and HMAC secret (returned once)' })
  async rotateCredentials(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.rotateCredentials(
      auth,
      id,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/precheck')
  @RequirePermissions('attendance:device:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Run firmware, SDK, network, and read-only command compatibility pre-check before hardware access',
  })
  async runPrecheck(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.runPrecheck(auth, id, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post(':id/authorize-physical')
  @RequirePermissions('attendance:device:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Record explicit authorization and hardware compatibility test verification for physical TCP/IP terminals',
  })
  async authorizePhysical(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.authorizeHardwareTest(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/sync')
  @RequirePermissions('attendance:device:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Authorized manual synchronization or delayed reconciliation via attendance-gateway service',
  })
  async triggerSync(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.triggerManualSync(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/usb-import')
  @RequirePermissions('attendance:device:mapping')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Read-only USB log import (.dat / .csv / .json) parsed via UsbImportAdapter on attendance-gateway',
  })
  async usbImport(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.usbImport(auth, id, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('queue/flush')
  @RequirePermissions('attendance:device:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Flush pending / dead-letter offline batches queued in attendance-gateway',
  })
  async flushQueue(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.deviceService.flushGatewayQueue(auth, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('mappings')
  @RequirePermissions('attendance:device:mapping')
  @ApiOperation({ summary: 'Create or update employee-to-device-user-ID (PIN) mapping' })
  async upsertMapping(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.upsertMapping(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Delete('mappings/:mappingId')
  @RequirePermissions('attendance:device:mapping')
  @ApiOperation({ summary: 'Remove employee-to-device-user-ID mapping' })
  async deleteMapping(
    @CurrentUser() auth: AuthContext,
    @Param('mappingId', ParseUUIDPipe) mappingId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.deleteMapping(
      auth,
      mappingId,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('quarantine/:quarantineId/resolve')
  @RequirePermissions('attendance:device:mapping')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Explicitly map quarantined unknown device user to employee and promote raw punches idempotently',
  })
  async resolveQuarantine(
    @CurrentUser() auth: AuthContext,
    @Param('quarantineId', ParseUUIDPipe) quarantineId: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.resolveQuarantine(
      auth,
      quarantineId,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('quarantine/:quarantineId/ignore')
  @RequirePermissions('attendance:device:mapping')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Ignore quarantined unknown device event without assigning any employee',
  })
  async ignoreQuarantine(
    @CurrentUser() auth: AuthContext,
    @Param('quarantineId', ParseUUIDPipe) quarantineId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.ignoreQuarantine(
      auth,
      quarantineId,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('failed/:failedId/retry')
  @RequirePermissions('attendance:device:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retry a failed ingestion record' })
  async retryFailed(
    @CurrentUser() auth: AuthContext,
    @Param('failedId', ParseUUIDPipe) failedId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.retryFailedEvent(
      auth,
      failedId,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('failed/:failedId/dismiss')
  @RequirePermissions('attendance:device:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dismiss a failed ingestion record' })
  async dismissFailed(
    @CurrentUser() auth: AuthContext,
    @Param('failedId', ParseUUIDPipe) failedId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.deviceService.dismissFailedEvent(
      auth,
      failedId,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }
}
