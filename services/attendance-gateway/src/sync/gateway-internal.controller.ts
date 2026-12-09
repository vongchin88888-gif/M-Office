import crypto from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  DeviceSyncTriggerDto,
  GatewayDeviceRuntimeConfigDto,
  IngestAttendanceEventsPayloadDto,
} from '@moffice/types';
import {
  type GatewayEnv,
  hasForbiddenBiometricOrMutationFields,
  usbDeviceImportSchema,
} from '@moffice/validation';
import type { Request } from 'express';
import type { MockScenarioInput } from '../interfaces/attendance-device-adapter.interface';
import { GatewaySyncService } from './gateway-sync.service';

@Controller('internal')
export class GatewayInternalController {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService<GatewayEnv, true>,
    @Inject(GatewaySyncService) private readonly syncService: GatewaySyncService,
  ) {}

  private assertInternalToken(req: Request): void {
    const incoming = req.header('x-gateway-token');
    const expected = this.config.get('GATEWAY_INTERNAL_TOKEN', { infer: true });
    if (!incoming || incoming.length !== expected.length) {
      throw new UnauthorizedException('Invalid gateway internal token.');
    }
    const ok = crypto.timingSafeEqual(Buffer.from(incoming, 'utf8'), Buffer.from(expected, 'utf8'));
    if (!ok) {
      throw new UnauthorizedException('Invalid gateway internal token.');
    }
  }

  @Get('queue')
  async getQueue(@Req() req: Request) {
    this.assertInternalToken(req);
    return this.syncService.getQueueSummary();
  }

  @Post('queue/flush')
  @HttpCode(HttpStatus.OK)
  async flushQueue(
    @Req() req: Request,
    @Body()
    body: {
      includeDeadLetters?: boolean;
      deviceConfigs?: GatewayDeviceRuntimeConfigDto[];
    },
  ) {
    this.assertInternalToken(req);
    return this.syncService.flushDueQueueItems(
      Boolean(body?.includeDeadLetters ?? true),
      Array.isArray(body?.deviceConfigs) ? body.deviceConfigs : undefined,
    );
  }

  @Post('queue/simulate-offline-batch')
  @HttpCode(HttpStatus.OK)
  async enqueueOfflineBatch(
    @Req() req: Request,
    @Body() body: { payload: IngestAttendanceEventsPayloadDto },
  ) {
    this.assertInternalToken(req);
    if (this.config.get('NODE_ENV', { infer: true }) === 'production') {
      throw new ForbiddenException('Offline queue simulation is disabled in production.');
    }
    if (!body?.payload || typeof body.payload !== 'object') {
      throw new BadRequestException('payload is required');
    }
    const forbidden = hasForbiddenBiometricOrMutationFields(body.payload);
    if (forbidden) {
      throw new ForbiddenException(`Prohibited field rejected: ${forbidden}`);
    }
    return this.syncService.simulateOfflineEnqueue(body.payload);
  }

  @Post('devices/:deviceCode/precheck')
  @HttpCode(HttpStatus.OK)
  async precheckDevice(
    @Req() req: Request,
    @Param('deviceCode') deviceCode: string,
    @Body() body: { deviceConfig: GatewayDeviceRuntimeConfigDto },
  ) {
    this.assertInternalToken(req);
    if (!body?.deviceConfig || body.deviceConfig.deviceCode !== deviceCode) {
      throw new BadRequestException('Matching deviceConfig payload is required.');
    }
    return this.syncService.runPrecheck(body.deviceConfig);
  }

  @Post('devices/:deviceCode/sync')
  @HttpCode(HttpStatus.OK)
  async syncDevice(
    @Req() req: Request,
    @Param('deviceCode') deviceCode: string,
    @Body()
    body: {
      deviceConfig: GatewayDeviceRuntimeConfigDto;
      triggerType?: DeviceSyncTriggerDto;
      mockScenario?: MockScenarioInput;
    },
  ) {
    this.assertInternalToken(req);
    if (!body?.deviceConfig || body.deviceConfig.deviceCode !== deviceCode) {
      throw new BadRequestException('Matching deviceConfig payload is required.');
    }
    return this.syncService.syncDevice(body.deviceConfig, {
      triggerType: body.triggerType ?? 'MANUAL_ADMIN',
      mockScenario: body.mockScenario,
    });
  }

  @Post('usb/parse-and-ingest')
  @HttpCode(HttpStatus.OK)
  async usbParseAndIngest(
    @Req() req: Request,
    @Body()
    body: {
      deviceConfig: GatewayDeviceRuntimeConfigDto;
      usbInput: unknown;
    },
  ) {
    this.assertInternalToken(req);
    if (!body?.deviceConfig) {
      throw new BadRequestException('deviceConfig is required.');
    }
    const usbParsed = usbDeviceImportSchema.parse(body.usbInput);
    try {
      return await this.syncService.parseAndIngestUsb(
        body.deviceConfig,
        {
          fileName: usbParsed.fileName,
          fileFormat: usbParsed.fileFormat,
          content: usbParsed.content,
          deviceClockUtc: usbParsed.deviceClockUtc ?? null,
        },
        usbParsed.runDailyReconcile,
      );
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Invalid USB export content.',
      );
    }
  }
}
