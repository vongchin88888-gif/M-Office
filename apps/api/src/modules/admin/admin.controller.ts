import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthTokenType } from '@moffice/database';
import type { Response } from 'express';
import {
  AllowAnyAuthenticated,
  CurrentUser,
  RequireAnyPermissions,
  RequirePermissions,
  type AuthContext,
  type RequestWithAuth,
} from '../../platform/security/auth.decorators';
import { AdminService } from './admin.service';

@ApiTags('Administration & RBAC (M15)')
@ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(@Inject(AdminService) private readonly adminService: AdminService) {}

  @Get('users/dashboard')
  @RequirePermissions('admin:users:view')
  @ApiOperation({ summary: 'Server-side aggregated User Management Dashboard (scoped)' })
  async usersDashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.adminService.getUsersDashboard(auth, query);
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

  @Post('users/export')
  @RequirePermissions('admin:users:export')
  @ApiOperation({ summary: 'Permission-aware Excel/PDF export for scoped users' })
  async exportUsers(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.adminService.exportUsers(auth, body, req.correlationId ?? 'unknown');
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Get('users/:id')
  @RequirePermissions('admin:users:view')
  @ApiOperation({ summary: 'Get single user details (enforces record-level anti-IDOR scope)' })
  async getUser(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.getUserById(auth, id);
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('users')
  @RequirePermissions('admin:users:create')
  @ApiOperation({ summary: 'Create user account with scoped role assignments' })
  async createUser(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.createUser(auth, body, req.correlationId ?? 'unknown');
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Patch('users/:id')
  @RequirePermissions('admin:users:update')
  @ApiOperation({ summary: 'Update user profile or active flag (scoped)' })
  async updateUser(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.updateUser(auth, id, body, req.correlationId ?? 'unknown');
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Put('users/:id/roles')
  @RequirePermissions('admin:users:assign')
  @ApiOperation({ summary: 'Assign roles and department scopes to a user' })
  async assignRoles(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.assignUserRoles(
      auth,
      id,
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

  @Post('users/:id/lock')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('admin:users:manage')
  @ApiOperation({ summary: 'Lock user account and revoke all active sessions' })
  async lockUser(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.lockUser(auth, id, body, req.correlationId ?? 'unknown');
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('users/:id/unlock')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('admin:users:manage')
  @ApiOperation({ summary: 'Unlock user account and reset failed login attempts' })
  async unlockUser(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.unlockUser(auth, id, req.correlationId ?? 'unknown');
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('users/:id/activation-token')
  @RequirePermissions('admin:users:manage')
  @ApiOperation({ summary: 'Issue single-use account activation token for secure delivery' })
  async issueActivationToken(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.issueUserToken(
      auth,
      id,
      AuthTokenType.ACTIVATION,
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

  @Post('users/:id/reset-token')
  @RequirePermissions('admin:users:manage')
  @ApiOperation({ summary: 'Issue single-use admin password reset token' })
  async issueResetToken(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.issueUserToken(
      auth,
      id,
      AuthTokenType.PASSWORD_RESET,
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

  @Get('roles')
  @RequirePermissions('admin:roles:view')
  @ApiOperation({ summary: 'List all RBAC roles with permission grants' })
  async listRoles(@Req() req: RequestWithAuth) {
    const data = await this.adminService.listRoles();
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('roles')
  @RequirePermissions('admin:roles:manage')
  @ApiOperation({ summary: 'Create a custom RBAC role' })
  async createRole(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.createRole(auth, body, req.correlationId ?? 'unknown');
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Patch('roles/:id')
  @RequirePermissions('admin:roles:manage')
  @ApiOperation({ summary: 'Update role bilingual labels, default scope, or active status' })
  async updateRole(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.updateRole(auth, id, body, req.correlationId ?? 'unknown');
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Get('permissions')
  @RequirePermissions('admin:roles:view')
  @ApiOperation({ summary: 'List all granular permissions across modules and 10 actions' })
  async listPermissions(@Req() req: RequestWithAuth) {
    const data = await this.adminService.listPermissions();
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Put('roles/:id/permissions')
  @RequirePermissions('admin:roles:manage')
  @ApiOperation({ summary: 'Save permission matrix grants and data scopes for a role' })
  async updateRolePermissions(
    @CurrentUser() auth: AuthContext,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.updateRolePermissions(
      auth,
      id,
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

  @Get('departments')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'List configurable departments visible to caller scope' })
  async listDepartments(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.adminService.listDepartments(auth);
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Get('operations/status')
  @RequireAnyPermissions('admin:users:view', 'security:audit:audit')
  @ApiOperation({
    summary:
      'Production deployment posture, maintenance mode state, worker queues, backups & Go-Live gates',
  })
  async getOperationsStatus(@Req() req: RequestWithAuth) {
    const data = await this.adminService.getOperationsStatus();
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Patch('operations/maintenance')
  @RequirePermissions('admin:roles:manage')
  @ApiOperation({ summary: 'Enable or disable global system maintenance mode with audit trail' })
  async setMaintenanceMode(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.adminService.setMaintenanceMode(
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

  @Post('operations/monitor-check')
  @HttpCode(HttpStatus.OK)
  @RequireAnyPermissions('admin:users:view', 'security:audit:audit')
  @ApiOperation({ summary: 'Execute live monitoring & release-readiness sweep with audit record' })
  async runMonitorCheck(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.adminService.runMonitorCheck(auth, req.correlationId ?? 'unknown');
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
