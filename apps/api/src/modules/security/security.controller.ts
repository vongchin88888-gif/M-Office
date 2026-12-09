import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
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
import { BackupService } from './backup.service';
import { SecurityService } from './security.service';

@ApiTags('Security & Audit (M14)')
@ApiBearerAuth()
@Controller('security')
export class SecurityController {
  constructor(
    @Inject(SecurityService) private readonly securityService: SecurityService,
    @Inject(BackupService) private readonly backupService: BackupService,
  ) {}

  @Get('sessions')
  @RequirePermissions('security:sessions:view')
  @ApiOperation({ summary: 'List active and historical sessions (scoped)' })
  async listSessions(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const result = await this.securityService.listSessions(auth, query);
    return {
      data: result,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        appliedScope: result.appliedScope,
        page: result.page,
        pageSize: result.pageSize,
        total: result.total,
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Delete('sessions/:id')
  @RequirePermissions('security:sessions:manage')
  @ApiOperation({ summary: 'Immediately revoke target user session' })
  async revokeSession(
    @CurrentUser() auth: AuthContext,
    @Param('id') sessionId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.securityService.revokeSession(
      auth,
      sessionId,
      req.correlationId ?? 'unknown',
    );
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('sessions/revoke-user/:userId')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('security:sessions:manage')
  @ApiOperation({ summary: 'Revoke all active sessions for a specific user' })
  async revokeAllUserSessions(
    @CurrentUser() auth: AuthContext,
    @Param('userId') userId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.securityService.revokeAllUserSessions(
      auth,
      userId,
      req.correlationId ?? 'unknown',
    );
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Get('audit/dashboard')
  @RequirePermissions('security:audit:audit')
  @ApiOperation({ summary: 'Server-side aggregated Authentication & Security Audit Dashboard' })
  async auditDashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.securityService.getAuditDashboard(auth, query);
    return {
      data: payload,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        appliedScope,
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('audit/export')
  @RequirePermissions('security:audit:export')
  @ApiOperation({ summary: 'Permission-aware Excel/PDF export for security audit logs' })
  async exportAudit(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.securityService.exportAuditLogs(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Post('backups/run')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('security:backup:manage')
  @ApiOperation({
    summary: 'Trigger AES-256-GCM encrypted PostgreSQL backup with retention pruning',
  })
  async runEncryptedBackup(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.backupService.runEncryptedBackup(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('backups/restore-drill')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('security:backup:manage')
  @ApiOperation({ summary: 'Execute isolated encrypted backup restore verification drill' })
  async runRestoreDrill(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.backupService.runIsolatedRestoreDrill(
      auth,
      req.correlationId ?? 'unknown',
    );
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Patch('backups/policy')
  @RequirePermissions('security:backup:manage')
  @ApiOperation({ summary: 'Update backup schedule & retention policy (days)' })
  async updateBackupPolicy(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.backupService.updatePolicy(auth, body, req.correlationId ?? 'unknown');
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }
}
