export function toVientianeDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Vientiane',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function toVientianeMonthString(date: Date): string {
  return toVientianeDateString(date).slice(0, 7);
}

export function vientianeDateStartToUtc(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000+07:00`);
}

export function vientianeDateEndToUtc(dateStr: string): Date {
  return new Date(`${dateStr}T23:59:59.999+07:00`);
}

export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

export function validateTripOdometer(params: {
  vehicleOdometerKm: number;
  startOdometerKm: number;
  endOdometerKm?: number | null;
}): { valid: boolean; reason?: string; distanceKm: number } {
  if (!Number.isInteger(params.startOdometerKm) || params.startOdometerKm < 0) {
    return {
      valid: false,
      reason: 'Start odometer reading must be a non-negative integer.',
      distanceKm: 0,
    };
  }
  if (params.startOdometerKm < params.vehicleOdometerKm) {
    return {
      valid: false,
      reason: `Start odometer (${params.startOdometerKm} km) cannot be below current vehicle odometer (${params.vehicleOdometerKm} km).`,
      distanceKm: 0,
    };
  }
  if (params.endOdometerKm === undefined || params.endOdometerKm === null) {
    return { valid: true, distanceKm: 0 };
  }
  if (!Number.isInteger(params.endOdometerKm) || params.endOdometerKm < 0) {
    return {
      valid: false,
      reason: 'End odometer reading must be a non-negative integer.',
      distanceKm: 0,
    };
  }
  if (params.endOdometerKm < params.startOdometerKm) {
    return {
      valid: false,
      reason: `End odometer (${params.endOdometerKm} km) cannot be lower than start odometer (${params.startOdometerKm} km).`,
      distanceKm: 0,
    };
  }
  return {
    valid: true,
    distanceKm: params.endOdometerKm - params.startOdometerKm,
  };
}

export function computeVehicleUtilizationRatePct(params: {
  bookings: Array<{ departureAtUtc: Date; returnAtUtc: Date }>;
  windowStartUtc: Date;
  windowEndUtc: Date;
  vehicleCount: number;
}): number {
  if (params.vehicleCount <= 0) return 0;
  const startMs = params.windowStartUtc.getTime();
  const endMs = params.windowEndUtc.getTime();
  if (endMs <= startMs) return 0;

  // Approximate operational capacity across window using standard 10h/day fleet availability
  const totalWindowDays = Math.max(1, (endMs - startMs) / 86_400_000);
  const availableHoursCapacity = totalWindowDays * 10 * params.vehicleCount;
  if (availableHoursCapacity <= 0) return 0;

  let bookedMs = 0;
  for (const b of params.bookings) {
    const overlapStart = Math.max(startMs, b.departureAtUtc.getTime());
    const overlapEnd = Math.min(endMs, b.returnAtUtc.getTime());
    if (overlapEnd > overlapStart) {
      bookedMs += overlapEnd - overlapStart;
    }
  }

  const bookedHours = bookedMs / 3_600_000;
  return Math.min(100, Math.round((bookedHours / availableHoursCapacity) * 1000) / 10);
}

export function daysBetweenLocalDates(fromDateLocal: string, toDateLocal: string): number {
  const fromMs = Date.parse(`${fromDateLocal}T00:00:00.000Z`);
  const toMs = Date.parse(`${toDateLocal}T00:00:00.000Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function maskDriverLicense(raw: string, allowFull: boolean): string {
  const clean = raw.trim();
  if (allowFull || !clean) return clean;
  if (clean.length <= 4) return '****';
  return `${'*'.repeat(Math.min(8, clean.length - 4))}${clean.slice(-4)}`;
}
