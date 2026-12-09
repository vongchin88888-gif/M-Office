import { describe, expect, it } from 'vitest';
import {
  computeVehicleUtilizationRatePct,
  daysBetweenLocalDates,
  maskDriverLicense,
  rangesOverlap,
  toVientianeDateString,
  validateTripOdometer,
} from './vehicle-schedule.util';

describe('Phase 13 Vehicle Schedule & Odometer Utilities', () => {
  it('enforces half-open interval overlap checks and Asia/Vientiane date mapping', () => {
    const a1 = new Date('2026-12-01T01:00:00.000Z'); // 08:00 ICT
    const a2 = new Date('2026-12-01T05:00:00.000Z'); // 12:00 ICT
    const b1 = new Date('2026-12-01T05:00:00.000Z'); // adjacent 12:00 ICT
    const b2 = new Date('2026-12-01T08:00:00.000Z'); // 15:00 ICT
    const c1 = new Date('2026-12-01T04:30:00.000Z'); // overlapping 11:30 ICT
    const c2 = new Date('2026-12-01T06:00:00.000Z');

    expect(rangesOverlap(a1, a2, b1, b2)).toBe(false);
    expect(rangesOverlap(a1, a2, c1, c2)).toBe(true);
    expect(toVientianeDateString(new Date('2026-12-01T20:00:00.000Z'))).toBe('2026-12-02');
  });

  it('prevents negative mileage and backwards odometer readings', () => {
    expect(validateTripOdometer({ vehicleOdometerKm: 10000, startOdometerKm: 9950 }).valid).toBe(
      false,
    );
    expect(
      validateTripOdometer({
        vehicleOdometerKm: 10000,
        startOdometerKm: 10050,
        endOdometerKm: 10040,
      }).valid,
    ).toBe(false);

    const ok = validateTripOdometer({
      vehicleOdometerKm: 10000,
      startOdometerKm: 10000,
      endOdometerKm: 10142,
    });
    expect(ok).toEqual({ valid: true, distanceKm: 142 });
  });

  it('computes safe 0-denominator utilization, expiry day deltas, and PII license masking', () => {
    expect(
      computeVehicleUtilizationRatePct({
        bookings: [],
        windowStartUtc: new Date('2026-12-01T00:00:00.000Z'),
        windowEndUtc: new Date('2026-12-01T23:59:59.000Z'),
        vehicleCount: 0,
      }),
    ).toBe(0);

    const pct = computeVehicleUtilizationRatePct({
      bookings: [
        {
          departureAtUtc: new Date('2026-12-01T01:00:00.000Z'),
          returnAtUtc: new Date('2026-12-01T06:00:00.000Z'),
        },
      ],
      windowStartUtc: new Date('2026-12-01T00:00:00.000Z'),
      windowEndUtc: new Date('2026-12-02T00:00:00.000Z'),
      vehicleCount: 1,
    });
    expect(pct).toBe(50);
    expect(daysBetweenLocalDates('2026-12-01', '2026-12-16')).toBe(15);
    expect(maskDriverLicense('LA-99887766', false)).toBe('*******7766');
    expect(maskDriverLicense('LA-99887766', true)).toBe('LA-99887766');
  });
});
