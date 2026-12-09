import { describe, expect, it } from 'vitest';
import {
  createFuelLogSchema,
  createMaintenanceLogSchema,
  createVehicleBookingSchema,
  createVehicleSchema,
  dispatchVehicleBookingSchema,
  returnVehicleBookingSchema,
} from './index';

describe('Phase 13 Vehicle Management (M09) Validation Schemas', () => {
  it('enforces non-negative odometer/cost bounds and strict return > departure windows', () => {
    expect(
      createVehicleSchema.parse({
        vehicleCode: 'VEH-TEST-01',
        plateNumber: 'ກກ 9001',
        make: 'Toyota',
        model: 'Hilux',
        odometerKm: 1000,
      }).odometerKm,
    ).toBe(1000);

    expect(() =>
      createVehicleSchema.parse({
        vehicleCode: 'VEH-TEST-02',
        plateNumber: 'ກກ 9002',
        make: 'Toyota',
        model: 'Hilux',
        odometerKm: -5,
      }),
    ).toThrow();

    expect(() =>
      createVehicleBookingSchema.parse({
        purposeLo: 'ໄປວຽກ',
        purposeEn: 'Field visit',
        destinationLo: 'ວຽງຈັນ',
        destinationEn: 'Vientiane',
        departureAtUtc: '2026-12-01T08:00:00.000Z',
        returnAtUtc: '2026-12-01T08:00:00.000Z',
      }),
    ).toThrow();
  });

  it('rejects negative mileage/fuel/maintenance values cleanly', () => {
    expect(() =>
      dispatchVehicleBookingSchema.parse({
        startOdometerKm: -1,
      }),
    ).toThrow();

    expect(() =>
      returnVehicleBookingSchema.parse({
        endOdometerKm: -10,
      }),
    ).toThrow();

    expect(() =>
      createFuelLogSchema.parse({
        vehicleId: '11111111-1111-4111-8111-111111111111',
        odometerKm: 5000,
        liters: 0,
        unitPrice: 20000,
      }),
    ).toThrow();

    expect(() =>
      createMaintenanceLogSchema.parse({
        vehicleId: '11111111-1111-4111-8111-111111111111',
        maintenanceType: 'ROUTINE_SERVICE',
        scheduledDateLocal: '2026-12-10',
        descriptionLo: 'ປ່ຽນນ້ຳມັນເຄື່ອງ',
        descriptionEn: 'Oil change',
        odometerKm: 20000,
        nextServiceKm: 19000,
      }),
    ).toThrow();
  });
});
