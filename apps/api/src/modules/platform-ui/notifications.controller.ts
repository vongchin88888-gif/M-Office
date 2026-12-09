import {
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
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { RequestWithCorrelation } from '../../common/middleware/correlation-id.middleware';
import {
  AllowAnyAuthenticated,
  CurrentUser,
  type AuthContext,
} from '../../platform/security/auth.decorators';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService,
  ) {}

  @Get()
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List own notifications ordered by unread status and timestamp' })
  async list(
    @CurrentUser() auth: AuthContext,
    @Query('limit') limit?: string,
    @Req() req?: RequestWithCorrelation,
  ) {
    const parsedLimit = limit ? Number(limit) : 30;
    const data = await this.notificationsService.listForUser(
      auth.userId,
      Number.isFinite(parsedLimit) ? parsedLimit : 30,
    );
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req?.correlationId ?? 'unknown',
        appliedScope: 'OWN' as const,
      },
    };
  }

  @Patch(':id/read')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Mark an own notification as read (anti-IDOR enforced)' })
  async markRead(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithCorrelation,
  ) {
    const data = await this.notificationsService.markRead(auth.userId, id);
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
        appliedScope: 'OWN' as const,
      },
    };
  }

  @Post('read-all')
  @AllowAnyAuthenticated()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all own unread notifications as read' })
  async markAllRead(@CurrentUser() auth: AuthContext, @Req() req: RequestWithCorrelation) {
    const data = await this.notificationsService.markAllRead(auth.userId);
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
        appliedScope: 'OWN' as const,
      },
    };
  }
}
