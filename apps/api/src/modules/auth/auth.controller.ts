import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  AllowAnyAuthenticated,
  CurrentUser,
  Public,
  SkipCsrf,
  type AuthContext,
  type RequestWithAuth,
} from '../../platform/security/auth.decorators';
import { AuthService } from './auth.service';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Post('login')
  @Public()
  @SkipCsrf()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate user with Argon2id and optional TOTP MFA' })
  async login(
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(
      body,
      req.ip ?? 'unknown',
      req.header('user-agent'),
      req.correlationId ?? 'unknown',
      res,
    );
    return {
      data: result,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('mfa/verify')
  @Public()
  @SkipCsrf()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Complete MFA challenge with TOTP or single-use backup code' })
  async verifyMfa(
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifyMfaChallenge(
      body,
      req.ip ?? 'unknown',
      req.header('user-agent'),
      req.correlationId ?? 'unknown',
      res,
    );
    return {
      data: result,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('refresh')
  @Public()
  @SkipCsrf()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rotate refresh token and issue fresh short-lived access JWT' })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const correlationId = (req as RequestWithAuth).correlationId ?? 'unknown';
    const result = await this.authService.refresh(req, res, correlationId);
    return {
      data: result,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId,
      },
    };
  }

  @Post('logout')
  @AllowAnyAuthenticated()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke current session and clear auth cookies' })
  async logout(
    @CurrentUser() auth: AuthContext,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.logout(auth, req.correlationId ?? 'unknown', res);
    return {
      data: result,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Get('me')
  @AllowAnyAuthenticated()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get authenticated user profile, roles, and effective permissions' })
  async me(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.authService.getMe(auth);
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('activate')
  @Public()
  @SkipCsrf()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate pending user account using single-use activation token' })
  async activate(@Body() body: unknown, @Req() req: RequestWithAuth) {
    const data = await this.authService.activateAccount(
      body,
      req.ip ?? 'unknown',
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

  @Post('password-reset/request')
  @Public()
  @SkipCsrf()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request password reset (anti-enumeration generic response)' })
  async requestReset(@Body() body: unknown, @Req() req: RequestWithAuth) {
    const data = await this.authService.requestPasswordReset(
      body,
      req.ip ?? 'unknown',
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

  @Post('password-reset/confirm')
  @Public()
  @SkipCsrf()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm password reset and revoke all active sessions' })
  async confirmReset(@Body() body: unknown, @Req() req: RequestWithAuth) {
    const data = await this.authService.confirmPasswordReset(
      body,
      req.ip ?? 'unknown',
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

  @Post('change-password')
  @AllowAnyAuthenticated()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change current authenticated user password' })
  async changePassword(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.authService.changePassword(
      auth,
      body,
      req.ip ?? 'unknown',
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

  @Post('mfa/setup')
  @AllowAnyAuthenticated()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Generate TOTP MFA setup URI and QR code' })
  async setupMfa(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.authService.setupMfa(auth);
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('mfa/confirm')
  @AllowAnyAuthenticated()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify TOTP code and enable MFA with recovery backup codes' })
  async confirmMfa(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.authService.confirmMfa(auth, body, req.correlationId ?? 'unknown');
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Post('mfa/disable')
  @AllowAnyAuthenticated()
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Disable TOTP MFA for current user after password & TOTP check' })
  async disableMfa(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.authService.disableMfa(auth, body, req.correlationId ?? 'unknown');
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Get('sessions')
  @AllowAnyAuthenticated()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List own active and historical login sessions' })
  async mySessions(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.authService.listMySessions(auth);
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        appliedScope: 'OWN',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }

  @Delete('sessions/:id')
  @AllowAnyAuthenticated()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke one of the current user own sessions' })
  async revokeMySession(
    @CurrentUser() auth: AuthContext,
    @Param('id') sessionId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.authService.revokeMySession(
      auth,
      sessionId,
      req.correlationId ?? 'unknown',
    );
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        appliedScope: 'OWN',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }
}
