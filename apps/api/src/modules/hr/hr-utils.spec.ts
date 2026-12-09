import { describe, expect, it } from 'vitest';
import { ContractStatus } from '@moffice/database';
import {
  classifyAgeGroup,
  classifyServiceYears,
  deriveContractStatus,
  maskNationalId,
} from './hr-utils';

describe('Phase 05 HR utility functions', () => {
  it('masks national IDs cleanly', () => {
    expect(maskNationalId('1234567890')).toBe('••••••7890');
    expect(maskNationalId('1234')).toBe('••••');
  });

  it('derives contract lifecycle status around 30-day expiry window', () => {
    const ref = new Date('2026-11-26T00:00:00.000Z');
    expect(deriveContractStatus(null, undefined, ref)).toBe(ContractStatus.ACTIVE);
    expect(deriveContractStatus(new Date('2026-11-20T00:00:00.000Z'), undefined, ref)).toBe(
      ContractStatus.EXPIRED,
    );
    expect(deriveContractStatus(new Date('2026-12-10T00:00:00.000Z'), undefined, ref)).toBe(
      ContractStatus.EXPIRING_SOON,
    );
    expect(deriveContractStatus(new Date('2027-06-01T00:00:00.000Z'), undefined, ref)).toBe(
      ContractStatus.ACTIVE,
    );
    expect(
      deriveContractStatus(new Date('2027-06-01T00:00:00.000Z'), ContractStatus.TERMINATED, ref),
    ).toBe(ContractStatus.TERMINATED);
  });

  it('classifies age groups and service year buckets accurately', () => {
    const ref = new Date('2026-11-26T00:00:00.000Z');
    expect(classifyAgeGroup(null, ref)).toBe('UNKNOWN');
    expect(classifyAgeGroup(new Date('2004-01-10T00:00:00.000Z'), ref)).toBe('<25');
    expect(classifyAgeGroup(new Date('1995-05-01T00:00:00.000Z'), ref)).toBe('25-34');
    expect(classifyAgeGroup(new Date('1984-05-01T00:00:00.000Z'), ref)).toBe('35-44');
    expect(classifyAgeGroup(new Date('1974-05-01T00:00:00.000Z'), ref)).toBe('45-54');
    expect(classifyAgeGroup(new Date('1968-05-01T00:00:00.000Z'), ref)).toBe('55+');

    expect(classifyServiceYears(null, ref)).toBe('UNKNOWN');
    expect(classifyServiceYears(new Date('2026-06-01T00:00:00.000Z'), ref)).toBe('<1y');
    expect(classifyServiceYears(new Date('2024-06-01T00:00:00.000Z'), ref)).toBe('1-3y');
    expect(classifyServiceYears(new Date('2022-06-01T00:00:00.000Z'), ref)).toBe('3-5y');
    expect(classifyServiceYears(new Date('2018-06-01T00:00:00.000Z'), ref)).toBe('5-10y');
    expect(classifyServiceYears(new Date('2012-06-01T00:00:00.000Z'), ref)).toBe('10y+');
  });
});
