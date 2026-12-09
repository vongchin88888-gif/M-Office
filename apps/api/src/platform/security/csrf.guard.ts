import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import crypto from 'node:crypto';
import { IS_PUBLIC_KEY, SKIP_CSRF_KEY, type RequestWithAuth } from './auth.decorators';

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RequestWithAuth>();
    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const skipCsrf = this.reflector.getAllAndOverride<boolean>(SKIP_CSRF_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic || skipCsrf) {
      return true;
    }

    // Bearer-authenticated API/CLI clients are immune to browser CSRF
    const authHeader = req.header('authorization');
    if (authHeader?.startsWith('Bearer ')) {
      return true;
    }

    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const hasAuthCookies = Boolean(cookies.moffice_at || cookies.moffice_rt);
    if (!hasAuthCookies) {
      return true;
    }

    const csrfCookie = cookies.moffice_csrf;
    const csrfHeader = req.header('x-csrf-token');
    if (!csrfCookie || !csrfHeader) {
      throw new ForbiddenException({
        code: 'CSRF_TOKEN_INVALID',
        messageKey: 'errors.security.csrfInvalid',
        message: 'Missing CSRF protection token.',
      });
    }

    const bufA = Buffer.from(csrfCookie, 'utf8');
    const bufB = Buffer.from(csrfHeader, 'utf8');
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      throw new ForbiddenException({
        code: 'CSRF_TOKEN_INVALID',
        messageKey: 'errors.security.csrfInvalid',
        message: 'Invalid CSRF protection token.',
      });
    }

    return true;
  }
}
