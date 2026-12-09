import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ApiProblemDetails } from '@moffice/types';
import type { Response } from 'express';
import { ZodError } from 'zod';
import type { RequestWithCorrelation } from '../middleware/correlation-id.middleware';

@Catch()
export class ProblemDetailsExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<RequestWithCorrelation>();
    const res = ctx.getResponse<Response>();

    const correlationId = req?.correlationId ?? 'unknown';
    const timestampUtc = new Date().toISOString();
    const path = req?.originalUrl ?? req?.url ?? '/';

    const problem = this.mapException(exception, correlationId, timestampUtc, path);

    if (problem.status >= 500) {
      this.logger.error(
        {
          correlationId,
          status: problem.status,
          code: problem.code,
          path,
        },
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    res.status(problem.status).type('application/problem+json').json(problem);
  }

  mapException(
    exception: unknown,
    correlationId: string,
    timestampUtc: string,
    path: string,
  ): ApiProblemDetails {
    if (exception instanceof ZodError) {
      return {
        type: 'https://m-office.lhse.internal/errors/VALIDATION_FAILED',
        title: 'Validation Failed',
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        code: 'VALIDATION_FAILED',
        messageKey: 'errors.validation.failed',
        detail: 'Request payload or query validation failed.',
        correlationId,
        timestampUtc,
        path,
        errors: exception.issues.map((issue) => ({
          field: issue.path.join('.') || 'body',
          code: issue.code,
          messageKey: 'errors.validation.invalidField',
          message: issue.message,
        })),
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();
      const body =
        typeof rawResponse === 'object' && rawResponse !== null
          ? (rawResponse as Record<string, unknown>)
          : { message: String(rawResponse) };

      const rawCode = typeof body.code === 'string' ? body.code : this.defaultCodeForStatus(status);
      const message = Array.isArray(body.message)
        ? body.message.join('; ')
        : typeof body.message === 'string'
          ? body.message
          : exception.message;

      return {
        type: `https://m-office.lhse.internal/errors/${rawCode}`,
        title: typeof body.error === 'string' ? body.error : exception.name,
        status,
        code: rawCode,
        messageKey: typeof body.messageKey === 'string' ? body.messageKey : `errors.http.${status}`,
        detail: message,
        correlationId,
        timestampUtc,
        path,
      };
    }

    const maybePrisma = exception as { code?: string; meta?: { target?: unknown } } | null;
    if (maybePrisma && typeof maybePrisma.code === 'string' && maybePrisma.code.startsWith('P2')) {
      if (maybePrisma.code === 'P2002') {
        return {
          type: 'https://m-office.lhse.internal/errors/CONFLICT_DUPLICATE',
          title: 'Conflict',
          status: HttpStatus.CONFLICT,
          code: 'CONFLICT_DUPLICATE',
          messageKey: 'errors.database.duplicate',
          detail: 'A record with the same unique key already exists.',
          correlationId,
          timestampUtc,
          path,
        };
      }
      if (maybePrisma.code === 'P2025') {
        return {
          type: 'https://m-office.lhse.internal/errors/RESOURCE_NOT_FOUND',
          title: 'Not Found',
          status: HttpStatus.NOT_FOUND,
          code: 'RESOURCE_NOT_FOUND',
          messageKey: 'errors.database.notFound',
          detail: 'Requested resource was not found.',
          correlationId,
          timestampUtc,
          path,
        };
      }
    }

    return {
      type: 'https://m-office.lhse.internal/errors/INTERNAL_SERVER_ERROR',
      title: 'Internal Server Error',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      messageKey: 'errors.internal',
      detail: 'An unexpected internal error occurred.',
      correlationId,
      timestampUtc,
      path,
    };
  }

  private defaultCodeForStatus(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'BAD_REQUEST';
      case HttpStatus.UNAUTHORIZED:
        return 'AUTH_UNAUTHORIZED';
      case HttpStatus.FORBIDDEN:
        return 'RBAC_PERMISSION_DENIED';
      case HttpStatus.NOT_FOUND:
        return 'RESOURCE_NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT_STATE';
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'VALIDATION_FAILED';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'RATE_LIMIT_EXCEEDED';
      default:
        return 'HTTP_ERROR';
    }
  }
}
