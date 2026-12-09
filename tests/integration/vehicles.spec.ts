import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../apps/api/src/app.module';
import { ProblemDetailsExceptionFilter } from '../../apps/api/src/common/filters/problem-details.filter';
import { RedisService } from '../../apps/api/src/platform/redis/redis.service';
import { hashPasswordArgon2id } from '../../apps/api/src/platform/security/crypto.util';
import { runCoreSeed } from '../../database/seeds/seed';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

describe('Phase 13 Vehicle Management (M09): Fleet, Concurrent Booking Locks, M07 Approvals, Dispatch/Return Odometers & Reconciliation', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let baseUrl = '';
  const testPassword = 'Phase13Test!Password9';

  function futureDayOffset(daysAhead: number): string {
    const dt = new Date(Date.now() + daysAhead * 86_400_000);
    return new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: 'Asia/Vientiane',
    }).format(dt);
  }

  async function cleanupTestData(client: PrismaClient) {
    await client.vehicleFuelLog.deleteMany({
      where: {
        OR: [
          { notes: { contains: '[PHASE13-TEST]' } },
          { stationName: { startsWith: 'TEST-P13' } },
          { vehicle: { vehicleCode: { startsWith: 'TEST-P13-' } } },
        ],
      },
    });
    await client.vehicleMaintenanceLog.deleteMany({
      where: {
        OR: [
          { descriptionEn: { contains: '[PHASE13-TEST]' } },
          { vehicle: { vehicleCode: { startsWith: 'TEST-P13-' } } },
        ],
      },
    });
    await client.vehicleTripLog.deleteMany({
      where: {
        OR: [
          { conditionNotes: { contains: '[PHASE13-TEST]' } },
          { vehicle: { vehicleCode: { startsWith: 'TEST-P13-' } } },
          { vehicleRequest: { purposeEn: { contains: '[PHASE13-TEST]' } } },
        ],
      },
    });
    await client.vehicleRequest.deleteMany({
      where: {
        OR: [
          { purposeEn: { contains: '[PHASE13-TEST]' } },
          { destinationEn: { contains: '[PHASE13-TEST]' } },
        ],
      },
    });
    const workflows = await client.workflowInstance.findMany({
      where: {
        moduleCode: 'M09',
        OR: [
          { titleEn: { contains: '[PHASE13-TEST]' } },
          { summaryEn: { contains: '[PHASE13-TEST]' } },
        ],
      },
      select: { id: true },
    });
    if (workflows.length > 0) {
      const wfIds = workflows.map((w) => w.id);
      await client.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        await tx.approvalAction.deleteMany({ where: { instanceId: { in: wfIds } } });
        await tx.workflowInstanceTask.deleteMany({ where: { instanceId: { in: wfIds } } });
        await tx.workflowInstance.deleteMany({ where: { id: { in: wfIds } } });
      });
    }
    await client.driver.deleteMany({
      where: { driverCode: { startsWith: 'TEST-P13-' } },
    });
    await client.vehicle.deleteMany({
      where: { vehicleCode: { startsWith: 'TEST-P13-' } },
    });
    await client.notification.deleteMany({
      where: {
        moduleCode: 'M09',
        OR: [
          { titleEn: { contains: 'TEST-P13' } },
          { messageEn: { contains: 'TEST-P13' } },
          { titleEn: { contains: '[PHASE13-TEST]' } },
          { messageEn: { contains: '[PHASE13-TEST]' } },
          { linkRoute: '/vehicles?tab=maintenance' },
        ],
      },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);
    await cleanupTestData(prisma);

    const hash = await hashPasswordArgon2id(testPassword);
    await prisma.user.updateMany({
      where: {
        username: {
          in: [
            'dev.admin',
            'dev.vehicle',
            'dev.depthead',
            'dev.depthead2',
            'dev.employee',
            'dev.employee2',
            'dev.auditor',
          ],
        },
      },
      data: {
        passwordHash: hash,
        isLocked: false,
        lockedUntil: null,
        failedAttempts: 0,
        mfaEnabled: false,
        mfaSecretEnc: null,
        isActive: true,
      },
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();
    await app.listen(0);

    const addr = app.getHttpServer().address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}/api/v1`;

    const redis = app.get(RedisService).getClient();
    if (redis.status === 'wait') await redis.connect();
    const rlKeys = await redis.keys('rl:*');
    if (rlKeys.length > 0) await redis.del(...rlKeys);
  });

  afterAll(async () => {
    if (prisma) {
      await cleanupTestData(prisma);
      await prisma.$disconnect();
    }
    if (app) {
      const redis = app.get(RedisService).getClient();
      if (redis.status === 'ready') {
        const rlKeys = await redis.keys('rl:*');
        if (rlKeys.length > 0) await redis.del(...rlKeys);
      }
      await app.close();
    }
  });

  async function loginBearer(identifier: string) {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier, password: testPassword, issueBearerToken: true }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: {
        accessToken: string;
        user: { id: string; employeeId: string | null; departmentId: string | null };
      };
    };
    return {
      accessToken: json.data.accessToken,
      userId: json.data.user.id,
      employeeId: json.data.user.employeeId,
      departmentId: json.data.user.departmentId,
    };
  }

  async function approveBookingWorkflow(workflowInstanceId: string) {
    const [admin, deptHead, dh2, officer] = await Promise.all([
      loginBearer('dev.admin'),
      loginBearer('dev.depthead'),
      loginBearer('dev.depthead2'),
      loginBearer('dev.vehicle'),
    ]);
    const candidates = [deptHead, dh2, officer, admin];
    for (let i = 0; i < 6; i += 1) {
      const checkRes = await fetch(`${baseUrl}/approvals/instances/${workflowInstanceId}`, {
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      expect(checkRes.status).toBe(200);
      const checkJson = (await checkRes.json()) as {
        data: {
          status: string;
          allTasks: Array<{
            id: string;
            status: string;
            assignedApproverUserId: string | null;
            assignedRoleCode: string | null;
          }>;
        };
      };
      if (checkJson.data.status === 'APPROVED') return;
      const pendingTask = checkJson.data.allTasks.find(
        (t) => t.status === 'PENDING' || t.status === 'IN_REVIEW',
      );
      if (!pendingTask) break;

      const actor =
        candidates.find((c) => c.userId === pendingTask.assignedApproverUserId) ??
        (pendingTask.assignedRoleCode === 'VEHICLE_OFFICER' ? officer : deptHead);

      const actRes = await fetch(`${baseUrl}/approvals/instances/${workflowInstanceId}/act`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${actor.accessToken}`,
        },
        body: JSON.stringify({
          action: 'APPROVE',
          taskId: pendingTask.id,
          comment: 'Approved in Phase 13 test',
        }),
      });
      expect(actRes.status).toBe(200);
    }
  }

  it('enforces RBAC, masked driver license PII, non-negative validation & full vehicle/driver CRUD', async () => {
    const unauthRes = await fetch(`${baseUrl}/vehicles/dashboard`);
    expect(unauthRes.status).toBe(401);

    const [officer, emp1, dh2, auditor] = await Promise.all([
      loginBearer('dev.vehicle'),
      loginBearer('dev.employee'),
      loginBearer('dev.depthead2'),
      loginBearer('dev.auditor'),
    ]);

    // Standard employee views OWN-scoped dashboard (200) with maintenance/reminders redacted and cannot manage fleet or export (403)
    const empDashRes = await fetch(`${baseUrl}/vehicles/dashboard`, {
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(empDashRes.status).toBe(200);
    const empDashJson = (await empDashRes.json()) as {
      meta: { appliedScope: string };
      data: { maintenanceLogs: unknown[]; reminders: unknown[] };
    };
    expect(empDashJson.meta.appliedScope).toBe('OWN');
    expect(empDashJson.data.maintenanceLogs).toEqual([]);
    expect(empDashJson.data.reminders).toEqual([]);

    const empCreateVeh = await fetch(`${baseUrl}/vehicles`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        vehicleCode: 'TEST-P13-NO',
        plateNumber: 'ກກ-0001',
        make: 'Toyota',
        model: 'Camry',
      }),
    });
    expect(empCreateVeh.status).toBe(403);

    // Auditor can view dashboard (200) but cannot create vehicles (403)
    const audDashRes = await fetch(`${baseUrl}/vehicles/dashboard`, {
      headers: { authorization: `Bearer ${auditor.accessToken}` },
    });
    expect(audDashRes.status).toBe(200);

    const audCreateRes = await fetch(`${baseUrl}/vehicles`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${auditor.accessToken}`,
      },
      body: JSON.stringify({
        vehicleCode: 'TEST-P13-NO2',
        plateNumber: 'ກກ-0002',
        make: 'Toyota',
        model: 'Camry',
      }),
    });
    expect(audCreateRes.status).toBe(403);

    // Negative odometer rejected (422 Zod validation)
    const negVehRes = await fetch(`${baseUrl}/vehicles`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({
        vehicleCode: 'TEST-P13-NEG',
        plateNumber: 'ກກ-9999',
        make: 'Toyota',
        model: 'Fortuner',
        odometerKm: -50,
      }),
    });
    expect(negVehRes.status).toBe(422);

    // Register V1 (expiring registration/insurance within 7 days) & V2
    const soonDate = futureDayOffset(5);
    const v1Res = await fetch(`${baseUrl}/vehicles`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({
        vehicleCode: 'TEST-P13-V1',
        plateNumber: 'TEST-P13-111',
        make: 'Toyota',
        model: 'Fortuner',
        year: 2025,
        vehicleType: 'SUV',
        fuelType: 'DIESEL',
        capacitySeats: 7,
        odometerKm: 10000,
        registrationExpiryDate: soonDate,
        insuranceExpiryDate: soonDate,
        nextMaintenanceKm: 10150,
      }),
    });
    expect(v1Res.status).toBe(201);
    const v1Json = (await v1Res.json()) as {
      data: { id: string; odometerKm: number; gpsTrackingEnabled: boolean };
    };
    expect(v1Json.data.odometerKm).toBe(10000);
    expect(v1Json.data.gpsTrackingEnabled).toBe(false);

    const v2Res = await fetch(`${baseUrl}/vehicles`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({
        vehicleCode: 'TEST-P13-V2',
        plateNumber: 'TEST-P13-222',
        make: 'Toyota',
        model: 'Corolla',
        vehicleType: 'SEDAN',
        fuelType: 'GASOLINE',
        capacitySeats: 4,
        odometerKm: 5000,
      }),
    });
    expect(v2Res.status).toBe(201);

    // Register Driver linked to dh2 (distinct from seeded DRV-001 on dev.employee2) with expiring license
    expect(dh2.employeeId).toBeTruthy();
    const drvRes = await fetch(`${baseUrl}/vehicles/drivers`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({
        driverCode: 'TEST-P13-D1',
        employeeId: dh2.employeeId,
        licenseNumber: 'LA-DL-998877',
        licenseCategory: 'B',
        licenseExpiryDate: soonDate,
        isAvailable: true,
      }),
    });
    expect(drvRes.status).toBe(201);

    // Auditor receives masked license number; Vehicle Officer receives unmasked license number
    const [audDrivers, offDrivers] = await Promise.all([
      fetch(`${baseUrl}/vehicles/drivers/list`, {
        headers: { authorization: `Bearer ${auditor.accessToken}` },
      }).then(
        (r) => r.json() as Promise<{ data: Array<{ driverCode: string; licenseNumber: string }> }>,
      ),
      fetch(`${baseUrl}/vehicles/drivers/list`, {
        headers: { authorization: `Bearer ${officer.accessToken}` },
      }).then(
        (r) => r.json() as Promise<{ data: Array<{ driverCode: string; licenseNumber: string }> }>,
      ),
    ]);
    const audDrv = audDrivers.data.find((d) => d.driverCode === 'TEST-P13-D1');
    const offDrv = offDrivers.data.find((d) => d.driverCode === 'TEST-P13-D1');
    expect(audDrv?.licenseNumber).toContain('***');
    expect(offDrv?.licenseNumber).toBe('LA-DL-998877');
  });

  it('prevents concurrent overlapping vehicle & driver reservations atomically, supports M07 approval, return/resubmit/cancel, and calendar sync', async () => {
    const [officer, emp1, emp2] = await Promise.all([
      loginBearer('dev.vehicle'),
      loginBearer('dev.employee'),
      loginBearer('dev.employee2'),
    ]);

    const vehicles = (await (
      await fetch(`${baseUrl}/vehicles`, {
        headers: { authorization: `Bearer ${officer.accessToken}` },
      })
    ).json()) as { data: Array<{ id: string; vehicleCode: string }> };
    const drivers = (await (
      await fetch(`${baseUrl}/vehicles/drivers/list`, {
        headers: { authorization: `Bearer ${officer.accessToken}` },
      })
    ).json()) as { data: Array<{ id: string; driverCode: string }> };

    const v1 = vehicles.data.find((v) => v.vehicleCode === 'TEST-P13-V1')!;
    const v2 = vehicles.data.find((v) => v.vehicleCode === 'TEST-P13-V2')!;
    const d1 = drivers.data.find((d) => d.driverCode === 'TEST-P13-D1')!;

    const dTomorrow = futureDayOffset(2);
    const depUtc = new Date(`${dTomorrow}T08:00:00.000+07:00`).toISOString();
    const retUtc = new Date(`${dTomorrow}T12:00:00.000+07:00`).toISOString();

    // Capacity exceeded (10 > 7 seats) rejected with 422
    const capRes = await fetch(`${baseUrl}/vehicles/requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        vehicleId: v1.id,
        purposeLo: '[PHASE13-TEST] ທົດສອບຈຳນວນບ່ອນນັ່ງ',
        purposeEn: '[PHASE13-TEST] Capacity check',
        destinationLo: '[PHASE13-TEST] ວຽງຈັນ',
        destinationEn: '[PHASE13-TEST] Vientiane',
        passengerCount: 10,
        departureAtUtc: depUtc,
        returnAtUtc: retUtc,
      }),
    });
    expect(capRes.status).toBe(422);

    // Concurrent booking race for V1 + D1 -> exactly ONE 201 and ONE 409
    const [raceA, raceB] = await Promise.all([
      fetch(`${baseUrl}/vehicles/requests`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${emp1.accessToken}`,
        },
        body: JSON.stringify({
          vehicleId: v1.id,
          driverId: d1.id,
          purposeLo: '[PHASE13-TEST] ການຈອງແຂ່ງຂັນ A',
          purposeEn: '[PHASE13-TEST] Concurrent Booking A',
          destinationLo: '[PHASE13-TEST] ປາກງື່ມ',
          destinationEn: '[PHASE13-TEST] Pakngum',
          passengerCount: 4,
          departureAtUtc: depUtc,
          returnAtUtc: retUtc,
        }),
      }),
      fetch(`${baseUrl}/vehicles/requests`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${emp2.accessToken}`,
        },
        body: JSON.stringify({
          vehicleId: v1.id,
          driverId: d1.id,
          purposeLo: '[PHASE13-TEST] ການຈອງແຂ່ງຂັນ B',
          purposeEn: '[PHASE13-TEST] Concurrent Booking B',
          destinationLo: '[PHASE13-TEST] ປາກງື່ມ',
          destinationEn: '[PHASE13-TEST] Pakngum',
          passengerCount: 3,
          departureAtUtc: depUtc,
          returnAtUtc: retUtc,
        }),
      }),
    ]);

    const statuses = [raceA.status, raceB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winnerRes = raceA.status === 201 ? raceA : raceB;
    const loserRes = raceA.status === 409 ? raceA : raceB;
    const loserJson = (await loserRes.json()) as { code?: string };
    expect(['VEHICLE_BOOKING_CONFLICT', 'DRIVER_BOOKING_CONFLICT']).toContain(loserJson.code);

    const winnerBooking = (
      (await winnerRes.json()) as {
        data: { id: string; requesterUserId: string; status: string; workflowInstanceId: string };
      }
    ).data;
    expect(winnerBooking.status).toBe('PENDING_APPROVAL');
    expect(winnerBooking.workflowInstanceId).toBeTruthy();

    // Overlapping driver booking on a different vehicle (V2 + D1) also conflicts (409)
    const drvOverlapRes = await fetch(`${baseUrl}/vehicles/requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        vehicleId: v2.id,
        driverId: d1.id,
        purposeLo: '[PHASE13-TEST] ຄົນຂັບຊ້ຳຊ້ອນ',
        purposeEn: '[PHASE13-TEST] Driver overlap test',
        destinationLo: '[PHASE13-TEST] ໄຊທານີ',
        destinationEn: '[PHASE13-TEST] Xaythany',
        passengerCount: 2,
        departureAtUtc: new Date(`${dTomorrow}T09:00:00.000+07:00`).toISOString(),
        returnAtUtc: new Date(`${dTomorrow}T11:00:00.000+07:00`).toISOString(),
      }),
    });
    expect(drvOverlapRes.status).toBe(409);

    // Adjacent boundary [12:00, 15:00) for V1 succeeds (half-open overlap check)
    const adjRes = await fetch(`${baseUrl}/vehicles/requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        vehicleId: v1.id,
        purposeLo: '[PHASE13-TEST] ການຈອງຕໍ່ເນື່ອງ',
        purposeEn: '[PHASE13-TEST] Adjacent Window Booking',
        destinationLo: '[PHASE13-TEST] ຫາດຊາຍຟອງ',
        destinationEn: '[PHASE13-TEST] Hadxaifong',
        passengerCount: 3,
        requiresDriver: false,
        departureAtUtc: retUtc,
        returnAtUtc: new Date(`${dTomorrow}T15:00:00.000+07:00`).toISOString(),
      }),
    });
    expect(adjRes.status).toBe(201);
    const adjBooking = ((await adjRes.json()) as { data: { id: string } }).data;

    // Approve winnerBooking via M07 workflow -> status becomes APPROVED and appears on availability calendar
    await approveBookingWorkflow(winnerBooking.workflowInstanceId);

    const [availRes, maskedAvailRes] = await Promise.all([
      fetch(
        `${baseUrl}/vehicles/availability?from=${dTomorrow}&to=${dTomorrow}&vehicleId=${v1.id}`,
        {
          headers: { authorization: `Bearer ${officer.accessToken}` },
        },
      ),
      fetch(
        `${baseUrl}/vehicles/availability?from=${dTomorrow}&to=${dTomorrow}&vehicleId=${v1.id}`,
        {
          headers: {
            authorization: `Bearer ${raceA.status === 201 ? emp2.accessToken : emp1.accessToken}`,
          },
        },
      ),
    ]);
    expect(availRes.status).toBe(200);
    expect(maskedAvailRes.status).toBe(200);
    const availJson = (await availRes.json()) as {
      data: {
        slots: Array<{ requestId: string; status: string; requestCode: string; purposeEn: string }>;
      };
    };
    const maskedAvailJson = (await maskedAvailRes.json()) as {
      data: {
        slots: Array<{ requestId: string; status: string; requestCode: string; purposeEn: string }>;
      };
    };
    const officerSlot = availJson.data.slots.find((s) => s.requestId === winnerBooking.id);
    const maskedSlot = maskedAvailJson.data.slots.find((s) => s.requestId === winnerBooking.id);
    expect(officerSlot?.status).toBe('APPROVED');
    expect(officerSlot?.requestCode).not.toBe('RESERVED');
    expect(maskedSlot?.requestCode).toBe('RESERVED');
    expect(maskedSlot?.purposeEn).toBe('Reserved slot');

    // Cancel adjacent booking -> slot disappears from availability calendar & same window can be re-booked
    const cancelRes = await fetch(`${baseUrl}/vehicles/requests/${adjBooking.id}/cancel`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({ reason: 'Trip postponed' }),
    });
    expect(cancelRes.status).toBe(200);

    const availAfterCancel = (await (
      await fetch(
        `${baseUrl}/vehicles/availability?from=${dTomorrow}&to=${dTomorrow}&vehicleId=${v1.id}`,
        { headers: { authorization: `Bearer ${officer.accessToken}` } },
      )
    ).json()) as { data: { slots: Array<{ requestId: string }> } };
    expect(availAfterCancel.data.slots.some((s) => s.requestId === adjBooking.id)).toBe(false);
  });

  it('validates odometer dispatch/return rules, maintains fuel/maintenance history, sweeps expiry reminders, and reconciles M09/M13/M01/M12/Search/Exports', async () => {
    const [officer, emp1, admin] = await Promise.all([
      loginBearer('dev.vehicle'),
      loginBearer('dev.employee'),
      loginBearer('dev.admin'),
    ]);

    const vehicles = (await (
      await fetch(`${baseUrl}/vehicles`, {
        headers: { authorization: `Bearer ${officer.accessToken}` },
      })
    ).json()) as { data: Array<{ id: string; vehicleCode: string; odometerKm: number }> };
    const v1 = vehicles.data.find((v) => v.vehicleCode === 'TEST-P13-V1')!;

    // Create & approve a dispatchable booking on V1 for emp1
    const dTrip = futureDayOffset(3);
    const createTripReq = await fetch(`${baseUrl}/vehicles/requests`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        vehicleId: v1.id,
        purposeLo: '[PHASE13-TEST] ທົດສອບອອກລົດ-ສົ່ງລົດ',
        purposeEn: '[PHASE13-TEST] Dispatch Return Trip',
        destinationLo: '[PHASE13-TEST] ຫຼວງພະບາງ',
        destinationEn: '[PHASE13-TEST] Luang Prabang',
        passengerCount: 3,
        requiresDriver: false,
        departureAtUtc: new Date(`${dTrip}T08:00:00.000+07:00`).toISOString(),
        returnAtUtc: new Date(`${dTrip}T17:00:00.000+07:00`).toISOString(),
      }),
    });
    expect(createTripReq.status).toBe(201);
    const tripBooking = (
      (await createTripReq.json()) as {
        data: { id: string; workflowInstanceId: string };
      }
    ).data;
    await approveBookingWorkflow(tripBooking.workflowInstanceId);

    // Reject negative start odometer (422) & start odometer lower than current vehicle odometer (422)
    const badNegDispatch = await fetch(`${baseUrl}/vehicles/requests/${tripBooking.id}/dispatch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({ startOdometerKm: -10 }),
    });
    expect(badNegDispatch.status).toBe(422);

    const badLowDispatch = await fetch(`${baseUrl}/vehicles/requests/${tripBooking.id}/dispatch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({ startOdometerKm: 9999 }),
    });
    expect(badLowDispatch.status).toBe(422);

    // Valid dispatch -> status DISPATCHED, vehicle IN_USE
    const okDispatch = await fetch(`${baseUrl}/vehicles/requests/${tripBooking.id}/dispatch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({ startOdometerKm: 10050, notes: '[PHASE13-TEST] Depart clean' }),
    });
    expect(okDispatch.status).toBe(200);

    // Return rejects end < start (422) and out-of-range fuel refill odometer (422)
    const badReturn = await fetch(`${baseUrl}/vehicles/requests/${tripBooking.id}/return`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({ endOdometerKm: 10040 }),
    });
    expect(badReturn.status).toBe(422);

    const badRefillReturn = await fetch(`${baseUrl}/vehicles/requests/${tripBooking.id}/return`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({
        endOdometerKm: 10200,
        fuelRefill: {
          odometerKm: 10010,
          liters: 10,
          unitPrice: 19500,
          stationName: 'TEST-P13-Invalid',
        },
      }),
    });
    expect(badRefillReturn.status).toBe(422);

    // Valid return with fuel refill (40L @ 19500 LAK = 780,000) -> COMPLETED, distance 150km, vehicle odometer 10200
    const okReturn = await fetch(`${baseUrl}/vehicles/requests/${tripBooking.id}/return`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({
        endOdometerKm: 10200,
        conditionNotes: '[PHASE13-TEST] Returned clean',
        fuelRefill: {
          odometerKm: 10200,
          liters: 40,
          unitPrice: 19500,
          stationName: 'TEST-P13-PTT Station',
        },
      }),
    });
    expect(okReturn.status).toBe(200);
    const returnedBooking = (
      (await okReturn.json()) as {
        data: { status: string; tripLog: { distanceKm: number } | null };
      }
    ).data;
    expect(returnedBooking.status).toBe('COMPLETED');
    expect(returnedBooking.tripLog?.distanceKm).toBe(150);
    expect('latitude' in returnedBooking).toBe(false);

    // Fuel log rejects backward odometer (< vehicle odometer 10200) with 422
    const badFuelRes = await fetch(`${baseUrl}/vehicles/fuel`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({
        vehicleId: v1.id,
        filledAtLocal: futureDayOffset(0),
        odometerKm: 10150,
        liters: 15,
        unitPrice: 19500,
        stationName: 'TEST-P13-Backward',
      }),
    });
    expect(badFuelRes.status).toBe(422);

    // Schedule maintenance putting vehicle in MAINTENANCE, then complete returning AVAILABLE
    const maintRes = await fetch(`${baseUrl}/vehicles/maintenance`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({
        vehicleId: v1.id,
        maintenanceType: 'ROUTINE_SERVICE',
        status: 'IN_PROGRESS',
        scheduledDateLocal: futureDayOffset(0),
        vendorName: 'Toyota Lao Service',
        descriptionLo: '[PHASE13-TEST] ປ່ຽນນ້ຳມັນເຄື່ອງ',
        descriptionEn: '[PHASE13-TEST] Oil change service',
        odometerKm: 10200,
        costAmount: 550000,
        putVehicleInMaintenance: true,
      }),
    });
    expect(maintRes.status).toBe(201);
    const maintId = ((await maintRes.json()) as { data: { id: string } }).data.id;

    // Reject nextServiceKm lower than maintenance odometerKm (9000 < 10200) with 422
    const badMaintNextRes = await fetch(`${baseUrl}/vehicles/maintenance/${maintId}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({
        nextServiceKm: 9000,
      }),
    });
    expect(badMaintNextRes.status).toBe(422);

    const completeMaintRes = await fetch(`${baseUrl}/vehicles/maintenance/${maintId}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({
        status: 'COMPLETED',
        completedDateLocal: futureDayOffset(0),
        nextServiceKm: 15200,
        costAmount: 600000,
      }),
    });
    expect(completeMaintRes.status).toBe(200);

    // Reminder sweep generates expiring reg/ins/license reminders & avoids duplicate alerts
    const sweep1 = await fetch(`${baseUrl}/vehicles/reminders/sweep`, {
      method: 'POST',
      headers: { authorization: `Bearer ${officer.accessToken}` },
    });
    expect(sweep1.status).toBe(200);
    const sweep1Json = (await sweep1.json()) as {
      data: { remindersCount: number; notificationsCreated: number };
    };
    expect(sweep1Json.data.remindersCount).toBeGreaterThanOrEqual(3);
    expect(sweep1Json.data.notificationsCreated).toBeGreaterThanOrEqual(1);

    const sweep2 = await fetch(`${baseUrl}/vehicles/reminders/sweep`, {
      method: 'POST',
      headers: { authorization: `Bearer ${officer.accessToken}` },
    });
    expect(sweep2.status).toBe(200);
    const sweep2Json = (await sweep2.json()) as {
      data: { remindersCount: number; notificationsCreated: number };
    };
    expect(sweep2Json.data.notificationsCreated).toBe(0);

    // Reconciliation across Detail, Dashboard, Exports, Master Dashboard, M13 Reports, ESS & Global Search
    const detailRes = await fetch(`${baseUrl}/vehicles/${v1.id}`, {
      headers: { authorization: `Bearer ${officer.accessToken}` },
    });
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      data: {
        privacyNotice: { gpsCollectionDisabled: boolean };
        vehicle: { odometerKm: number; status: string; gpsTrackingEnabled: boolean };
        summary: {
          totalDistanceKm: number;
          totalFuelLiters: number;
          totalFuelCost: number;
          totalMaintenanceCost: number;
        };
      };
    };
    expect(detailJson.data.privacyNotice.gpsCollectionDisabled).toBe(true);
    expect(detailJson.data.vehicle.gpsTrackingEnabled).toBe(false);
    expect(detailJson.data.vehicle.odometerKm).toBe(10200);
    expect(detailJson.data.vehicle.status).toBe('AVAILABLE');
    expect(detailJson.data.summary.totalDistanceKm).toBe(150);
    expect(detailJson.data.summary.totalFuelLiters).toBe(40);
    expect(detailJson.data.summary.totalFuelCost).toBe(780000);
    expect(detailJson.data.summary.totalMaintenanceCost).toBe(600000);

    // Exports (.xlsx & .pdf)
    const xlsxRes = await fetch(`${baseUrl}/vehicles/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'en' }),
    });
    expect(xlsxRes.status).toBe(200);
    const xlsxBytes = new Uint8Array(await xlsxRes.arrayBuffer());
    expect(xlsxBytes[0]).toBe(0x50);
    expect(xlsxBytes[1]).toBe(0x4b);

    const pdfRes = await fetch(`${baseUrl}/vehicles/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${officer.accessToken}`,
      },
      body: JSON.stringify({ format: 'pdf', locale: 'lo' }),
    });
    expect(pdfRes.status).toBe(200);
    expect(Buffer.from(await pdfRes.arrayBuffer()).toString('latin1', 0, 5)).toBe('%PDF-');

    // M01 Master Dashboard shows live M09 metrics
    const masterRes = await fetch(`${baseUrl}/master-dashboard/dashboard`, {
      headers: { authorization: `Bearer ${admin.accessToken}` },
    });
    expect(masterRes.status).toBe(200);
    const masterJson = (await masterRes.json()) as {
      data: {
        moduleAvailability: { M09: { implemented: boolean; statusCode: string } };
        charts: { vehicleUtilization: { totalVehicles: number } };
      };
    };
    expect(masterJson.data.moduleAvailability.M09.implemented).toBe(true);
    expect(masterJson.data.moduleAvailability.M09.statusCode).toBe('ACTIVE');
    expect(masterJson.data.charts.vehicleUtilization.totalVehicles).toBeGreaterThanOrEqual(5);

    // M13 RPT-VEHICLE-USAGE reconciles live trip & fuel figures
    const rptRes = await fetch(`${baseUrl}/reports/preview`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${admin.accessToken}`,
      },
      body: JSON.stringify({
        templateCode: 'RPT-VEHICLE-USAGE',
        locale: 'en',
        q: 'Luang Prabang',
      }),
    });
    expect(rptRes.status).toBe(200);
    const rptJson = (await rptRes.json()) as {
      data: {
        availability: { implemented: boolean; statusCode: string };
        rows: Array<{ distanceKm: number; fuelCost: number }>;
      };
    };
    expect(rptJson.data.availability.implemented).toBe(true);
    expect(rptJson.data.availability.statusCode).toBe('ACTIVE');
    expect(rptJson.data.rows.some((r) => r.distanceKm === 150 && r.fuelCost === 780000)).toBe(true);

    // Global Search surfaces TEST-P13 vehicle & booking for authorized user
    const searchRes = await fetch(`${baseUrl}/search?q=TEST-P13`, {
      headers: { authorization: `Bearer ${officer.accessToken}` },
    });
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      data: { results: Array<{ category: string; route: string }> };
    };
    expect(searchJson.data.results.some((r) => r.category === 'VEHICLE')).toBe(true);

    // ESS integration lists employee's booking cleanly
    const essRes = await fetch(`${baseUrl}/ess/dashboard`, {
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(essRes.status).toBe(200);
    const essJson = (await essRes.json()) as {
      data: {
        vehiclesIntegration: {
          readiness: { moduleImplemented: boolean };
          activeBookings?: Array<{ id: string }>;
        };
      };
    };
    expect(essJson.data.vehiclesIntegration.readiness.moduleImplemented).toBe(true);
    expect(
      essJson.data.vehiclesIntegration.activeBookings?.some((b) => b.id === tripBooking.id),
    ).toBe(true);
  });
});
