import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuthTokenType, DataScope, SecuritySeverity } from '@moffice/database';
import type {
  AuthenticatedUserProfile,
  EffectivePermissionGrant,
  LoginResponse,
  MfaSetupResponse,
} from '@moffice/types';
import {
  activateAccountSchema,
  type ApiEnv,
  changePasswordSchema,
  loginSchema,
  mfaConfirmSchema,
  mfaDisableSchema,
  mfaVerifySchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
} from '@moffice/validation';
import type { Request, Response } from 'express';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { RedisService } from '../../platform/redis/redis.service';
import type { AuthContext } from '../../platform/security/auth.decorators';
import {
  buildTotpOtpauthUri,
  decryptSecretAesGcm,
  encryptSecretAesGcm,
  generateBackupCodes,
  generateOpaqueToken,
  generateTotpSecret,
  hashPasswordArgon2id,
  sha256Hex,
  verifyPasswordHash,
  verifyTotpCode,
} from '../../platform/security/crypto.util';
import { isPrivilegedRoleSet } from '../../platform/security/jwt-auth.guard';
import { SseService } from '../../platform/sse/sse.service';
import { NotificationsService } from '../platform-ui/notifications.service';

interface MfaChallengeClaims {
  sub: string;
  typ: 'mfa_challenge';
}

interface MfaSetupClaims {
  sub: string;
  secEnc: string;
  typ: 'mfa_setup';
}

const SCOPE_RANK: Record<DataScope, number> = {
  OWN: 1,
  ASSIGNED: 2,
  DEPARTMENT: 3,
  GLOBAL: 4,
};

@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redisService: RedisService,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(ConfigService) private readonly configService: ConfigService<ApiEnv, true>,
    @Inject(SseService) private readonly sseService: SseService,
    @Inject(NotificationsService) private readonly notificationsService: NotificationsService,
  ) {}

  async login(
    rawBody: unknown,
    ipAddress: string,
    userAgent: string | undefined,
    correlationId: string,
    res: Response,
  ): Promise<LoginResponse> {
    const dto = loginSchema.parse(rawBody);
    const normalizedIdentifier = dto.identifier.toLowerCase();

    await this.enforceRateLimit(
      `rl:login:ip:${ipAddress}`,
      `rl:login:id:${normalizedIdentifier}`,
      ipAddress,
      normalizedIdentifier,
      correlationId,
    );

    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { username: { equals: dto.identifier, mode: 'insensitive' } },
          { email: { equals: dto.identifier, mode: 'insensitive' } },
        ],
        deletedAt: null,
      },
      include: {
        employee: { include: { department: true } },
        userRoles: {
          include: {
            departmentScope: true,
            role: {
              include: { rolePermissions: { include: { permission: true } } },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      await this.recordSecurityEvent({
        usernameAttempt: dto.identifier,
        eventType: 'AUTH_LOGIN_FAILED',
        severity: SecuritySeverity.LOW,
        ipAddress,
        userAgent,
        correlationId,
        detailsJson: { reason: 'UNKNOWN_OR_INACTIVE' },
      });
      throw new UnauthorizedException({
        code: 'AUTH_INVALID_CREDENTIALS',
        messageKey: 'errors.auth.invalidCredentials',
        message: 'Invalid username/email or password.',
      });
    }

    if (user.isLocked || (user.lockedUntil && user.lockedUntil.getTime() > Date.now())) {
      await this.recordSecurityEvent({
        userId: user.id,
        usernameAttempt: dto.identifier,
        eventType: 'AUTH_LOGIN_BLOCKED_LOCKED',
        severity: SecuritySeverity.MEDIUM,
        ipAddress,
        userAgent,
        correlationId,
      });
      throw new HttpException(
        {
          code: 'AUTH_ACCOUNT_LOCKED',
          messageKey: 'errors.auth.accountLocked',
          message: 'User account is locked. Contact IT/Super Administrator.',
        },
        HttpStatus.LOCKED,
      );
    }

    const passwordCheck = await verifyPasswordHash(user.passwordHash, dto.password);
    if (!passwordCheck.valid) {
      const threshold = this.configService.get('AUTH_LOCKOUT_THRESHOLD', { infer: true });
      const lockMinutes = this.configService.get('AUTH_LOCKOUT_MINUTES', { infer: true });
      const nextAttempts = user.failedAttempts + 1;
      const shouldLock = nextAttempts >= threshold;
      const lockedUntil = shouldLock ? new Date(Date.now() + lockMinutes * 60_000) : null;

      await this.prisma.$transaction([
        this.prisma.user.update({
          where: { id: user.id },
          data: {
            failedAttempts: nextAttempts,
            lockedUntil,
          },
        }),
        this.prisma.securityEvent.create({
          data: {
            userId: user.id,
            usernameAttempt: dto.identifier,
            eventType: shouldLock ? 'AUTH_ACCOUNT_AUTO_LOCKED' : 'AUTH_LOGIN_FAILED',
            severity: shouldLock ? SecuritySeverity.HIGH : SecuritySeverity.LOW,
            ipAddress,
            userAgent: userAgent?.slice(0, 500),
            correlationId,
            detailsJson: { failedAttempts: nextAttempts, threshold },
          },
        }),
      ]);

      this.sseService.emit({ module: 'M14', event: 'security.login.failed' });

      if (shouldLock) {
        throw new HttpException(
          {
            code: 'AUTH_ACCOUNT_LOCKED',
            messageKey: 'errors.auth.accountLocked',
            message: 'Account temporarily locked after repeated failed login attempts.',
          },
          HttpStatus.LOCKED,
        );
      }

      throw new UnauthorizedException({
        code: 'AUTH_INVALID_CREDENTIALS',
        messageKey: 'errors.auth.invalidCredentials',
        message: 'Invalid username/email or password.',
      });
    }

    // Opportunistically upgrade legacy scrypt hash to Argon2id
    const upgradedHash = passwordCheck.needsRehash
      ? await hashPasswordArgon2id(dto.password)
      : undefined;

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedAttempts: 0,
        lockedUntil: null,
        ...(upgradedHash ? { passwordHash: upgradedHash } : {}),
      },
    });

    if (user.mfaEnabled) {
      if (!dto.mfaCode) {
        const mfaChallengeToken = await this.jwtService.signAsync(
          { sub: user.id, typ: 'mfa_challenge' } satisfies MfaChallengeClaims,
          {
            secret: this.configService.get('JWT_ACCESS_SECRET', { infer: true }),
            expiresIn: '5m',
          },
        );
        return {
          mfaRequired: true,
          mfaChallengeToken,
        };
      }
      await this.verifyUserMfaSecretOrBackup(user.id, dto.mfaCode, ipAddress, correlationId);
    }

    return this.createAuthenticatedSession(user.id, ipAddress, userAgent, correlationId, res);
  }

  async verifyMfaChallenge(
    rawBody: unknown,
    ipAddress: string,
    userAgent: string | undefined,
    correlationId: string,
    res: Response,
  ): Promise<LoginResponse> {
    const dto = mfaVerifySchema.parse(rawBody);

    let claims: MfaChallengeClaims;
    try {
      claims = await this.jwtService.verifyAsync<MfaChallengeClaims>(dto.challengeToken, {
        secret: this.configService.get('JWT_ACCESS_SECRET', { infer: true }),
      });
    } catch {
      throw new UnauthorizedException({
        code: 'AUTH_MFA_CHALLENGE_EXPIRED',
        messageKey: 'errors.auth.mfaChallengeExpired',
        message: 'MFA challenge token expired. Please sign in again.',
      });
    }

    if (claims.typ !== 'mfa_challenge' || !claims.sub) {
      throw new UnauthorizedException({
        code: 'AUTH_MFA_INVALID',
        messageKey: 'errors.auth.mfaInvalid',
        message: 'Invalid MFA challenge token.',
      });
    }

    await this.verifyUserMfaSecretOrBackup(claims.sub, dto.code, ipAddress, correlationId);
    return this.createAuthenticatedSession(claims.sub, ipAddress, userAgent, correlationId, res);
  }

  async refresh(req: Request, res: Response, correlationId: string): Promise<LoginResponse> {
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const bodyToken = (req.body as { refreshToken?: string } | undefined)?.refreshToken;
    const rawRefreshToken = cookies.moffice_rt ?? bodyToken;

    if (!rawRefreshToken) {
      throw new UnauthorizedException({
        code: 'AUTH_REFRESH_MISSING',
        messageKey: 'errors.auth.refreshMissing',
        message: 'Refresh token missing.',
      });
    }

    const tokenHash = sha256Hex(rawRefreshToken);
    const existingToken = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { session: true, user: true },
    });

    if (!existingToken) {
      throw new UnauthorizedException({
        code: 'AUTH_REFRESH_INVALID',
        messageKey: 'errors.auth.refreshInvalid',
        message: 'Invalid refresh token.',
      });
    }

    // Refresh token reuse detection -> revoke entire token family + session
    if (existingToken.revokedAt || existingToken.replacedById) {
      await this.prisma.$transaction([
        this.prisma.refreshToken.updateMany({
          where: { familyId: existingToken.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        }),
        this.prisma.userSession.update({
          where: { id: existingToken.sessionId },
          data: { revokedAt: new Date(), revokeReason: 'REFRESH_TOKEN_REUSE_DETECTED' },
        }),
        this.prisma.securityEvent.create({
          data: {
            userId: existingToken.userId,
            eventType: 'REFRESH_TOKEN_REUSE',
            severity: SecuritySeverity.CRITICAL,
            ipAddress: req.ip ?? null,
            userAgent: req.header('user-agent')?.slice(0, 500) ?? null,
            correlationId,
            detailsJson: {
              familyId: existingToken.familyId,
              sessionId: existingToken.sessionId,
            },
          },
        }),
      ]);

      await this.redisService
        .getClient()
        .setex(`session:revoked:${existingToken.sessionId}`, 3600, '1')
        .catch(() => undefined);

      this.clearAuthCookies(res);
      throw new UnauthorizedException({
        code: 'AUTH_REFRESH_REUSED',
        messageKey: 'errors.auth.refreshReused',
        message: 'Refresh token reuse detected. Session revoked.',
      });
    }

    if (
      existingToken.expiresAt.getTime() <= Date.now() ||
      existingToken.session.revokedAt ||
      existingToken.session.expiresAt.getTime() <= Date.now() ||
      !existingToken.user.isActive ||
      existingToken.user.isLocked
    ) {
      throw new UnauthorizedException({
        code: 'AUTH_SESSION_EXPIRED',
        messageKey: 'errors.auth.sessionExpired',
        message: 'Session has expired or been revoked.',
      });
    }

    const newRawRefresh = generateOpaqueToken(48);
    const newRefreshHash = sha256Hex(newRawRefresh);
    const refreshTtlDays = this.configService.get('REFRESH_TOKEN_TTL_DAYS', { infer: true });
    const newExpiresAt = new Date(Date.now() + refreshTtlDays * 86_400_000);

    await this.prisma.$transaction(async (tx) => {
      const created = await tx.refreshToken.create({
        data: {
          sessionId: existingToken.sessionId,
          userId: existingToken.userId,
          tokenHash: newRefreshHash,
          familyId: existingToken.familyId,
          expiresAt: newExpiresAt,
        },
      });
      await tx.refreshToken.update({
        where: { id: existingToken.id },
        data: {
          revokedAt: new Date(),
          replacedById: created.id,
        },
      });
      await tx.userSession.update({
        where: { id: existingToken.sessionId },
        data: { lastActiveAt: new Date() },
      });
    });

    const profile = await this.loadUserProfile(existingToken.userId, existingToken.sessionId);
    const accessToken = await this.signAccessToken(
      existingToken.userId,
      existingToken.sessionId,
      existingToken.user.username,
    );
    const csrfToken = generateOpaqueToken(24);
    this.setAuthCookies(res, accessToken, newRawRefresh, csrfToken);

    return {
      mfaRequired: false,
      accessToken,
      csrfToken,
      user: profile,
    };
  }

  async logout(auth: AuthContext, correlationId: string, res: Response): Promise<{ ok: true }> {
    await this.prisma.$transaction([
      this.prisma.userSession.update({
        where: { id: auth.sessionId },
        data: { revokedAt: new Date(), revokeReason: 'USER_LOGOUT' },
      }),
      this.prisma.refreshToken.updateMany({
        where: { sessionId: auth.sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M14',
          action: 'AUTH_LOGOUT',
          entityType: 'UserSession',
          entityId: auth.sessionId,
          correlationId,
        },
      }),
      this.prisma.securityEvent.create({
        data: {
          userId: auth.userId,
          usernameAttempt: auth.username,
          eventType: 'AUTH_LOGOUT',
          severity: SecuritySeverity.LOW,
          correlationId,
        },
      }),
    ]);

    await this.redisService
      .getClient()
      .setex(`session:revoked:${auth.sessionId}`, 3600, '1')
      .catch(() => undefined);

    this.sseService.emit({ module: 'M14', event: 'security.session.revoked' });
    this.clearAuthCookies(res);
    return { ok: true };
  }

  async getMe(auth: AuthContext): Promise<AuthenticatedUserProfile> {
    return this.loadUserProfile(auth.userId, auth.sessionId);
  }

  async activateAccount(rawBody: unknown, ipAddress: string, correlationId: string) {
    const dto = activateAccountSchema.parse(rawBody);
    const tokenHash = sha256Hex(dto.token);

    const authToken = await this.prisma.authToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (
      !authToken ||
      authToken.tokenType !== AuthTokenType.ACTIVATION ||
      authToken.usedAt ||
      authToken.expiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException({
        code: 'AUTH_TOKEN_INVALID',
        messageKey: 'errors.auth.activationTokenInvalid',
        message: 'Activation token is invalid or expired.',
      });
    }

    const passwordHash = await hashPasswordArgon2id(dto.newPassword);

    await this.prisma.$transaction([
      this.prisma.authToken.update({
        where: { id: authToken.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: authToken.userId },
        data: {
          passwordHash,
          passwordUpdatedAt: new Date(),
          mustChangePassword: false,
          isActive: true,
          isLocked: false,
          failedAttempts: 0,
          lockedUntil: null,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: authToken.userId,
          moduleCode: 'M14',
          action: 'AUTH_ACCOUNT_ACTIVATED',
          entityType: 'User',
          entityId: authToken.userId,
          ipAddress,
          correlationId,
        },
      }),
      this.prisma.securityEvent.create({
        data: {
          userId: authToken.userId,
          usernameAttempt: authToken.user.username,
          eventType: 'AUTH_ACCOUNT_ACTIVATED',
          severity: SecuritySeverity.LOW,
          ipAddress,
          correlationId,
        },
      }),
    ]);

    return { activated: true };
  }

  async requestPasswordReset(
    rawBody: unknown,
    ipAddress: string,
    correlationId: string,
  ): Promise<{ accepted: true }> {
    const dto = passwordResetRequestSchema.parse(rawBody);
    await this.enforceRateLimit(
      `rl:reset:ip:${ipAddress}`,
      `rl:reset:id:${dto.identifier.toLowerCase()}`,
      ipAddress,
      dto.identifier,
      correlationId,
    );

    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { username: { equals: dto.identifier, mode: 'insensitive' } },
          { email: { equals: dto.identifier, mode: 'insensitive' } },
        ],
        deletedAt: null,
      },
    });

    if (user && user.isActive) {
      const rawToken = generateOpaqueToken(32);
      const tokenHash = sha256Hex(rawToken);
      await this.prisma.$transaction([
        this.prisma.authToken.create({
          data: {
            userId: user.id,
            tokenType: AuthTokenType.PASSWORD_RESET,
            tokenHash,
            expiresAt: new Date(Date.now() + 30 * 60_000),
          },
        }),
        this.prisma.securityEvent.create({
          data: {
            userId: user.id,
            usernameAttempt: user.username,
            eventType: 'AUTH_PASSWORD_RESET_REQUESTED',
            severity: SecuritySeverity.LOW,
            ipAddress,
            correlationId,
          },
        }),
      ]);
    }

    // Uniform response prevents user enumeration
    return { accepted: true };
  }

  async confirmPasswordReset(rawBody: unknown, ipAddress: string, correlationId: string) {
    const dto = passwordResetConfirmSchema.parse(rawBody);
    const tokenHash = sha256Hex(dto.token);

    const authToken = await this.prisma.authToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (
      !authToken ||
      authToken.tokenType !== AuthTokenType.PASSWORD_RESET ||
      authToken.usedAt ||
      authToken.expiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException({
        code: 'AUTH_TOKEN_INVALID',
        messageKey: 'errors.auth.resetTokenInvalid',
        message: 'Password reset token is invalid or expired.',
      });
    }

    const passwordHash = await hashPasswordArgon2id(dto.newPassword);
    const activeSessions = await this.prisma.userSession.findMany({
      where: { userId: authToken.userId, revokedAt: null },
      select: { id: true },
    });

    await this.prisma.$transaction([
      this.prisma.authToken.update({
        where: { id: authToken.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: authToken.userId },
        data: {
          passwordHash,
          passwordUpdatedAt: new Date(),
          mustChangePassword: false,
          failedAttempts: 0,
          lockedUntil: null,
        },
      }),
      this.prisma.userSession.updateMany({
        where: { userId: authToken.userId, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'PASSWORD_RESET' },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: authToken.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: authToken.userId,
          moduleCode: 'M14',
          action: 'AUTH_PASSWORD_RESET_CONFIRMED',
          entityType: 'User',
          entityId: authToken.userId,
          ipAddress,
          correlationId,
        },
      }),
      this.prisma.securityEvent.create({
        data: {
          userId: authToken.userId,
          usernameAttempt: authToken.user.username,
          eventType: 'AUTH_PASSWORD_RESET_CONFIRMED',
          severity: SecuritySeverity.MEDIUM,
          ipAddress,
          correlationId,
        },
      }),
    ]);

    for (const s of activeSessions) {
      await this.redisService
        .getClient()
        .setex(`session:revoked:${s.id}`, 3600, '1')
        .catch(() => undefined);
    }

    return { reset: true };
  }

  async changePassword(
    auth: AuthContext,
    rawBody: unknown,
    ipAddress: string,
    correlationId: string,
  ) {
    const dto = changePasswordSchema.parse(rawBody);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });

    const verified = await verifyPasswordHash(user.passwordHash, dto.currentPassword);
    if (!verified.valid) {
      throw new UnauthorizedException({
        code: 'AUTH_INVALID_CREDENTIALS',
        messageKey: 'errors.auth.currentPasswordInvalid',
        message: 'Current password is incorrect.',
      });
    }

    const newHash = await hashPasswordArgon2id(dto.newPassword);
    const otherSessions = await this.prisma.userSession.findMany({
      where: { userId: auth.userId, id: { not: auth.sessionId }, revokedAt: null },
      select: { id: true },
    });

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: auth.userId },
        data: {
          passwordHash: newHash,
          passwordUpdatedAt: new Date(),
          mustChangePassword: false,
        },
      }),
      this.prisma.userSession.updateMany({
        where: { userId: auth.userId, id: { not: auth.sessionId }, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'PASSWORD_CHANGED' },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M14',
          action: 'AUTH_PASSWORD_CHANGED',
          entityType: 'User',
          entityId: auth.userId,
          ipAddress,
          correlationId,
        },
      }),
    ]);

    for (const s of otherSessions) {
      await this.redisService
        .getClient()
        .setex(`session:revoked:${s.id}`, 3600, '1')
        .catch(() => undefined);
    }

    await this.notificationsService
      .createForUser({
        userId: auth.userId,
        moduleCode: 'M14',
        titleLo: 'ລະຫັດຜ່ານຖືກປ່ຽນແລ້ວ',
        titleEn: 'Password Changed',
        messageLo: 'ລະຫັດຜ່ານຂອງທ່ານຖືກປ່ຽນ ແລະ ເຊສຊັນອື່ນໆຖືກຍົກເລີກແລ້ວ.',
        messageEn: 'Your password was updated and all other sessions were revoked.',
        severity: SecuritySeverity.MEDIUM,
        linkRoute: '/ess/security',
      })
      .catch(() => undefined);

    return { changed: true };
  }

  async setupMfa(auth: AuthContext): Promise<MfaSetupResponse> {
    const secretBase32 = generateTotpSecret();
    const otpauthUri = buildTotpOtpauthUri(auth.username, 'M-Office LHSE', secretBase32);
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUri);
    const masterKey = this.configService.get('DEVICE_CREDENTIAL_KEY', { infer: true });
    const secEnc = encryptSecretAesGcm(secretBase32, masterKey);

    const setupToken = await this.jwtService.signAsync(
      { sub: auth.userId, secEnc, typ: 'mfa_setup' } satisfies MfaSetupClaims,
      {
        secret: this.configService.get('JWT_ACCESS_SECRET', { infer: true }),
        expiresIn: '10m',
      },
    );

    return {
      otpauthUri,
      qrCodeDataUrl,
      secretMasked: `${secretBase32.slice(0, 4)}••••${secretBase32.slice(-4)}`,
      setupToken,
    };
  }

  async confirmMfa(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = mfaConfirmSchema.parse(rawBody);
    let claims: MfaSetupClaims;
    try {
      claims = await this.jwtService.verifyAsync<MfaSetupClaims>(dto.setupToken, {
        secret: this.configService.get('JWT_ACCESS_SECRET', { infer: true }),
      });
    } catch {
      throw new BadRequestException({
        code: 'AUTH_MFA_SETUP_EXPIRED',
        messageKey: 'errors.auth.mfaSetupExpired',
        message: 'MFA setup token expired.',
      });
    }

    if (claims.typ !== 'mfa_setup' || claims.sub !== auth.userId) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'MFA setup token does not belong to current user.',
      });
    }

    const masterKey = this.configService.get('DEVICE_CREDENTIAL_KEY', { infer: true });
    const secretBase32 = decryptSecretAesGcm(claims.secEnc, masterKey);
    if (!verifyTotpCode(secretBase32, dto.code)) {
      throw new BadRequestException({
        code: 'AUTH_MFA_INVALID_CODE',
        messageKey: 'errors.auth.mfaInvalidCode',
        message: 'Invalid 6-digit TOTP verification code.',
      });
    }

    const backupCodes = generateBackupCodes(8);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: auth.userId },
        data: {
          mfaEnabled: true,
          mfaSecretEnc: claims.secEnc,
          mfaBackupCodesJson: backupCodes.hashed,
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M14',
          action: 'AUTH_MFA_ENABLED',
          entityType: 'User',
          entityId: auth.userId,
          correlationId,
        },
      }),
      this.prisma.securityEvent.create({
        data: {
          userId: auth.userId,
          usernameAttempt: auth.username,
          eventType: 'AUTH_MFA_ENABLED',
          severity: SecuritySeverity.LOW,
          correlationId,
        },
      }),
    ]);

    await this.notificationsService
      .createForUser({
        userId: auth.userId,
        moduleCode: 'M14',
        titleLo: 'ເປີດໃຊ້ງານ MFA ສຳເລັດ',
        titleEn: 'MFA Enabled',
        messageLo: 'ບັນຊີຂອງທ່ານໄດ້ເປີດການຢືນຢັນຕົວຕົນ 2 ຊັ້ນ (TOTP) ແລ້ວ.',
        messageEn: 'Two-factor authentication (TOTP MFA) is now active on your account.',
        severity: SecuritySeverity.LOW,
        linkRoute: '/ess/security',
      })
      .catch(() => undefined);

    return { enabled: true, backupCodes: backupCodes.plain };
  }

  async disableMfa(auth: AuthContext, rawBody: unknown, correlationId: string) {
    const dto = mfaDisableSchema.parse(rawBody);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });

    const passwordCheck = await verifyPasswordHash(user.passwordHash, dto.password);
    if (!passwordCheck.valid) {
      throw new UnauthorizedException({
        code: 'AUTH_INVALID_CREDENTIALS',
        messageKey: 'errors.auth.invalidCredentials',
        message: 'Incorrect password.',
      });
    }

    if (user.mfaEnabled) {
      await this.verifyUserMfaSecretOrBackup(auth.userId, dto.code, null, correlationId);
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: auth.userId },
        data: {
          mfaEnabled: false,
          mfaSecretEnc: null,
          mfaBackupCodesJson: [],
        },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          actorRole: auth.roleCodes[0] ?? null,
          moduleCode: 'M14',
          action: 'AUTH_MFA_DISABLED',
          entityType: 'User',
          entityId: auth.userId,
          correlationId,
        },
      }),
      this.prisma.securityEvent.create({
        data: {
          userId: auth.userId,
          usernameAttempt: auth.username,
          eventType: 'AUTH_MFA_DISABLED',
          severity: SecuritySeverity.MEDIUM,
          correlationId,
        },
      }),
    ]);

    await this.notificationsService
      .createForUser({
        userId: auth.userId,
        moduleCode: 'M14',
        titleLo: 'ປິດໃຊ້ງານ MFA ແລ້ວ',
        titleEn: 'MFA Disabled',
        messageLo: 'ການຢືນຢັນຕົວຕົນ 2 ຊັ້ນຖືກປິດໃຊ້ງານສຳລັບບັນຊີຂອງທ່ານ.',
        messageEn: 'Two-factor authentication has been disabled on your account.',
        severity: SecuritySeverity.MEDIUM,
        linkRoute: '/ess/security',
      })
      .catch(() => undefined);

    return { disabled: true };
  }

  async listMySessions(auth: AuthContext) {
    const sessions = await this.prisma.userSession.findMany({
      where: { userId: auth.userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return sessions.map((s) => ({
      id: s.id,
      userId: s.userId,
      username: auth.username,
      displayNameLo: auth.displayNameLo,
      displayNameEn: auth.displayNameEn,
      departmentId: auth.departmentId,
      departmentCode: auth.departmentCode,
      ipAddress: s.ipAddress,
      userAgent: s.userAgent,
      lastActiveAt: s.lastActiveAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      revokedAt: s.revokedAt ? s.revokedAt.toISOString() : null,
      revokeReason: s.revokeReason,
      createdAt: s.createdAt.toISOString(),
      isCurrent: s.id === auth.sessionId,
    }));
  }

  async revokeMySession(auth: AuthContext, sessionId: string, correlationId: string) {
    const session = await this.prisma.userSession.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== auth.userId) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'You can only revoke your own sessions.',
      });
    }

    await this.prisma.$transaction([
      this.prisma.userSession.update({
        where: { id: sessionId },
        data: { revokedAt: new Date(), revokeReason: 'SELF_REVOKED' },
      }),
      this.prisma.refreshToken.updateMany({
        where: { sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.auditLog.create({
        data: {
          actorUserId: auth.userId,
          moduleCode: 'M14',
          action: 'SESSION_SELF_REVOKED',
          entityType: 'UserSession',
          entityId: sessionId,
          correlationId,
        },
      }),
    ]);

    await this.redisService
      .getClient()
      .setex(`session:revoked:${sessionId}`, 3600, '1')
      .catch(() => undefined);

    return { revoked: true };
  }

  private async verifyUserMfaSecretOrBackup(
    userId: string,
    code: string,
    ipAddress: string | null,
    correlationId: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaSecretEnc) {
      throw new UnauthorizedException({
        code: 'AUTH_MFA_NOT_CONFIGURED',
        messageKey: 'errors.auth.mfaNotConfigured',
        message: 'MFA secret missing.',
      });
    }

    const masterKey = this.configService.get('DEVICE_CREDENTIAL_KEY', { infer: true });
    const secret = decryptSecretAesGcm(user.mfaSecretEnc, masterKey);
    if (verifyTotpCode(secret, code)) {
      return;
    }

    // Check single-use backup codes
    const hashedList = Array.isArray(user.mfaBackupCodesJson)
      ? (user.mfaBackupCodesJson as string[])
      : [];
    const candidateHash = sha256Hex(code.toUpperCase());
    const idx = hashedList.indexOf(candidateHash);
    if (idx >= 0) {
      const remaining = [...hashedList.slice(0, idx), ...hashedList.slice(idx + 1)];
      await this.prisma.user.update({
        where: { id: userId },
        data: { mfaBackupCodesJson: remaining },
      });
      await this.recordSecurityEvent({
        userId,
        usernameAttempt: user.username,
        eventType: 'AUTH_MFA_BACKUP_CODE_USED',
        severity: SecuritySeverity.MEDIUM,
        ipAddress,
        correlationId,
      });
      return;
    }

    await this.recordSecurityEvent({
      userId,
      usernameAttempt: user.username,
      eventType: 'AUTH_MFA_FAILED',
      severity: SecuritySeverity.MEDIUM,
      ipAddress,
      correlationId,
    });
    throw new UnauthorizedException({
      code: 'AUTH_MFA_INVALID_CODE',
      messageKey: 'errors.auth.mfaInvalidCode',
      message: 'Invalid MFA verification code.',
    });
  }

  private async createAuthenticatedSession(
    userId: string,
    ipAddress: string,
    userAgent: string | undefined,
    correlationId: string,
    res: Response,
  ): Promise<LoginResponse> {
    const refreshTtlDays = this.configService.get('REFRESH_TOKEN_TTL_DAYS', { infer: true });
    const expiresAt = new Date(Date.now() + refreshTtlDays * 86_400_000);
    const rawRefresh = generateOpaqueToken(48);
    const refreshHash = sha256Hex(rawRefresh);
    const familyId = crypto.randomUUID();

    const session = await this.prisma.$transaction(async (tx) => {
      const createdSession = await tx.userSession.create({
        data: {
          userId,
          ipAddress,
          userAgent: userAgent?.slice(0, 500) ?? null,
          expiresAt,
        },
      });
      await tx.refreshToken.create({
        data: {
          sessionId: createdSession.id,
          userId,
          tokenHash: refreshHash,
          familyId,
          expiresAt,
        },
      });
      await tx.user.update({
        where: { id: userId },
        data: { lastLoginAt: new Date(), failedAttempts: 0, lockedUntil: null },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: userId,
          moduleCode: 'M14',
          action: 'AUTH_LOGIN',
          entityType: 'UserSession',
          entityId: createdSession.id,
          ipAddress,
          correlationId,
        },
      });
      await tx.securityEvent.create({
        data: {
          userId,
          eventType: 'AUTH_LOGIN_SUCCESS',
          severity: SecuritySeverity.LOW,
          ipAddress,
          userAgent: userAgent?.slice(0, 500) ?? null,
          correlationId,
        },
      });
      return createdSession;
    });

    const profile = await this.loadUserProfile(userId, session.id);
    const accessToken = await this.signAccessToken(userId, session.id, profile.username);
    const csrfToken = generateOpaqueToken(24);
    this.setAuthCookies(res, accessToken, rawRefresh, csrfToken);

    this.sseService.emit({ module: 'M14', event: 'security.login.success' });

    return {
      mfaRequired: false,
      accessToken,
      csrfToken,
      user: profile,
    };
  }

  private async loadUserProfile(
    userId: string,
    sessionId: string,
  ): Promise<AuthenticatedUserProfile> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        employee: { include: { department: true } },
        userRoles: {
          include: {
            departmentScope: true,
            role: { include: { rolePermissions: { include: { permission: true } } } },
          },
        },
      },
    });

    const permMap = new Map<
      string,
      {
        moduleCode: string;
        action: EffectivePermissionGrant['action'];
        dataScope: DataScope;
        deptIds: Set<string>;
      }
    >();

    const roles: AuthenticatedUserProfile['roles'] = [];
    for (const ur of user.userRoles) {
      if (!ur.role.isActive) continue;
      roles.push({
        id: ur.role.id,
        code: ur.role.code,
        nameLo: ur.role.nameLo,
        nameEn: ur.role.nameEn,
        departmentScopeId: ur.departmentScopeId,
        departmentCode: ur.departmentScope?.code ?? null,
      });

      const fallbackDept = ur.departmentScopeId ?? user.employee?.departmentId ?? null;
      for (const rp of ur.role.rolePermissions) {
        const existing = permMap.get(rp.permission.code);
        if (!existing) {
          const deptIds = new Set<string>();
          if (rp.dataScope === 'DEPARTMENT' && fallbackDept) deptIds.add(fallbackDept);
          permMap.set(rp.permission.code, {
            moduleCode: rp.permission.moduleCode,
            action: rp.permission.action,
            dataScope: rp.dataScope,
            deptIds,
          });
        } else {
          if (SCOPE_RANK[rp.dataScope] > SCOPE_RANK[existing.dataScope]) {
            existing.dataScope = rp.dataScope;
          }
          if (rp.dataScope === 'DEPARTMENT' && fallbackDept) {
            existing.deptIds.add(fallbackDept);
          }
        }
      }
    }

    const permissions: EffectivePermissionGrant[] = Array.from(permMap.entries()).map(
      ([code, info]) => ({
        code,
        moduleCode: info.moduleCode,
        action: info.action,
        dataScope: info.dataScope,
        departmentScopeIds: Array.from(info.deptIds),
      }),
    );

    const roleCodes = roles.map((r) => r.code);
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      displayNameLo: user.displayNameLo,
      displayNameEn: user.displayNameEn,
      employeeId: user.employeeId,
      departmentId: user.employee?.departmentId ?? null,
      departmentCode: user.employee?.department.code ?? null,
      mfaEnabled: user.mfaEnabled,
      mfaRecommended: isPrivilegedRoleSet(roleCodes) && !user.mfaEnabled,
      mustChangePassword: user.mustChangePassword,
      sessionId,
      roles,
      permissions,
    };
  }

  private async signAccessToken(
    userId: string,
    sessionId: string,
    username: string,
  ): Promise<string> {
    const ttlMinutes = this.configService.get('ACCESS_TOKEN_TTL_MIN', { infer: true });
    return this.jwtService.signAsync(
      { sub: userId, sid: sessionId, username, typ: 'access' },
      {
        secret: this.configService.get('JWT_ACCESS_SECRET', { infer: true }),
        expiresIn: `${ttlMinutes}m`,
      },
    );
  }

  private setAuthCookies(
    res: Response,
    accessToken: string,
    refreshToken: string,
    csrfToken: string,
  ): void {
    const isProd = this.configService.get('NODE_ENV', { infer: true }) === 'production';
    const cookieSecureOverride = this.configService.get('COOKIE_SECURE', { infer: true });
    const secure = cookieSecureOverride ?? isProd;
    const accessTtlMs = this.configService.get('ACCESS_TOKEN_TTL_MIN', { infer: true }) * 60_000;
    const refreshTtlMs =
      this.configService.get('REFRESH_TOKEN_TTL_DAYS', { infer: true }) * 86_400_000;

    res.cookie('moffice_at', accessToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: accessTtlMs,
    });

    res.cookie('moffice_rt', refreshToken, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/api/v1/auth',
      maxAge: refreshTtlMs,
    });

    // Double-submit CSRF cookie readable by browser JS
    res.cookie('moffice_csrf', csrfToken, {
      httpOnly: false,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: refreshTtlMs,
    });
  }

  private clearAuthCookies(res: Response): void {
    res.clearCookie('moffice_at', { path: '/' });
    res.clearCookie('moffice_rt', { path: '/api/v1/auth' });
    res.clearCookie('moffice_csrf', { path: '/' });
  }

  private async enforceRateLimit(
    ipKey: string,
    idKey: string,
    ipAddress: string,
    identifier: string,
    correlationId: string,
  ): Promise<void> {
    const max = this.configService.get('AUTH_RATE_LIMIT_MAX', { infer: true });
    const windowSec = this.configService.get('AUTH_RATE_LIMIT_WINDOW_SEC', { infer: true });
    const redis = this.redisService.getClient();

    try {
      const [ipCount, idCount] = await Promise.all([redis.incr(ipKey), redis.incr(idKey)]);
      if (ipCount === 1) await redis.expire(ipKey, windowSec);
      if (idCount === 1) await redis.expire(idKey, windowSec);

      if (ipCount > max || idCount > max) {
        await this.recordSecurityEvent({
          usernameAttempt: identifier,
          eventType: 'AUTH_RATE_LIMITED',
          severity: SecuritySeverity.MEDIUM,
          ipAddress,
          correlationId,
          detailsJson: { ipCount, idCount, max, windowSec },
        });
        throw new HttpException(
          {
            code: 'RATE_LIMIT_EXCEEDED',
            messageKey: 'errors.auth.rateLimited',
            message: 'Too many authentication attempts. Please wait and try again.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (err) {
      if (err instanceof HttpException) throw err;
    }
  }

  private async recordSecurityEvent(data: {
    userId?: string;
    usernameAttempt?: string;
    eventType: string;
    severity: SecuritySeverity;
    ipAddress?: string | null;
    userAgent?: string;
    correlationId?: string;
    detailsJson?: Record<string, unknown>;
  }): Promise<void> {
    await this.prisma.securityEvent.create({
      data: {
        userId: data.userId ?? null,
        usernameAttempt: data.usernameAttempt ?? null,
        eventType: data.eventType,
        severity: data.severity,
        ipAddress: data.ipAddress ?? null,
        userAgent: data.userAgent?.slice(0, 500) ?? null,
        correlationId: data.correlationId ?? null,
        detailsJson: (data.detailsJson as never) ?? undefined,
      },
    });
  }
}
