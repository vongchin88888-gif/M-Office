import crypto from 'node:crypto';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiEnv } from '@moffice/validation';
import { Public, SkipCsrf } from '../../platform/security/auth.decorators';
import { AttendanceDeviceService } from './attendance-device.service';
import { DeviceIntegrationService, type RequestWithRawBody } from './device-integration.service';

@ApiTags('Integrations — Attendance Devices')
@Controller('integrations/attendance')
export class DeviceIntegrationController {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<ApiEnv, true>,
    @Inject(DeviceIntegrationService) private readonly integrationService: DeviceIntegrationService,
    @Inject(AttendanceDeviceService) private readonly deviceService: AttendanceDeviceService,
  ) {}

  @Public()
  @SkipCsrf()
  @Post('events')
  @HttpCode(HttpStatus.OK)
  @ApiHeader({ name: 'x-device-code', required: true })
  @ApiHeader({ name: 'x-device-timestamp', required: true })
  @ApiHeader({ name: 'x-device-nonce', required: true })
  @ApiHeader({ name: 'x-device-signature', required: true })
  @ApiOperation({
    summary:
      'Secure authenticated device/gateway event ingestion with TLS, HMAC verification, and replay protection',
  })
  async ingestEvents(@Req() req: RequestWithRawBody, @Body() body: unknown) {
    const correlationId = req.correlationId ?? crypto.randomUUID();
    const result = await this.integrationService.ingestEvents(req, body, correlationId);
    return {
      data: result,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId,
      },
    };
  }

  @Public()
  @Get('gateway-config')
  @ApiHeader({ name: 'x-gateway-token', required: true })
  @ApiOperation({
    summary: 'Internal authenticated runtime configuration feed for attendance-gateway service',
  })
  async getGatewayRuntimeConfig(@Req() req: RequestWithRawBody) {
    const incoming = req.header('x-gateway-token');
    const expected = this.config.get('GATEWAY_INTERNAL_TOKEN', { infer: true });
    if (!incoming || incoming.length !== expected.length) {
      throw new UnauthorizedException({
        code: 'GATEWAY_AUTH_INVALID',
        message: 'Invalid gateway token.',
      });
    }
    const ok = crypto.timingSafeEqual(Buffer.from(incoming, 'utf8'), Buffer.from(expected, 'utf8'));
    if (!ok) {
      throw new UnauthorizedException({
        code: 'GATEWAY_AUTH_INVALID',
        message: 'Invalid gateway token.',
      });
    }

    const configs = await this.deviceService.getRuntimeConfigsForGateway();
    return {
      data: configs,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? crypto.randomUUID(),
      },
    };
  }
}
