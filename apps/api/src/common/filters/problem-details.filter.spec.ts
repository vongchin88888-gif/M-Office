import { describe, expect, it } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { ProblemDetailsExceptionFilter } from './problem-details.filter';

describe('ProblemDetailsExceptionFilter', () => {
  const filter = new ProblemDetailsExceptionFilter();

  it('maps ZodError to 422 VALIDATION_FAILED RFC 7807 payload', () => {
    const schema = z.object({ code: z.string().min(3) });
    let err: unknown;
    try {
      schema.parse({ code: 'A' });
    } catch (e) {
      err = e;
    }
    const problem = filter.mapException(
      err,
      'corr-123',
      '2026-11-26T07:00:00.000Z',
      '/api/v1/test',
    );
    expect(problem.status).toBe(422);
    expect(problem.code).toBe('VALIDATION_FAILED');
    expect(problem.correlationId).toBe('corr-123');
    expect(problem.errors?.[0]?.field).toBe('code');
  });

  it('maps Nest HttpException cleanly', () => {
    const problem = filter.mapException(
      new NotFoundException('Department missing'),
      'corr-456',
      '2026-11-26T07:00:00.000Z',
      '/api/v1/departments/99',
    );
    expect(problem.status).toBe(404);
    expect(problem.code).toBe('RESOURCE_NOT_FOUND');
    expect(problem.detail).toBe('Department missing');
  });

  it('never leaks raw stack or internal message on unhandled 500 errors', () => {
    const problem = filter.mapException(
      new Error('secret db connection string leaked?'),
      'corr-789',
      '2026-11-26T07:00:00.000Z',
      '/api/v1/crash',
    );
    expect(problem.status).toBe(500);
    expect(problem.code).toBe('INTERNAL_SERVER_ERROR');
    expect(problem.detail).not.toContain('secret');
  });

  it('handles BadRequestException', () => {
    const problem = filter.mapException(
      new BadRequestException('Invalid payload'),
      'corr-001',
      '2026-11-26T07:00:00.000Z',
      '/api/v1/bad',
    );
    expect(problem.status).toBe(400);
    expect(problem.code).toBe('BAD_REQUEST');
  });
});
