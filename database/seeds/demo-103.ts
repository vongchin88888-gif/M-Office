import path from 'node:path';
import dotenv from 'dotenv';
import {
  AttendanceStatus,
  ContractStatus,
  ContractType,
  EmploymentStatus,
  Gender,
  PrismaClient,
} from '@prisma/client';
import { runCoreSeed } from './seed';

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

const prisma = new PrismaClient();

export async function runDemo103Seed(client: PrismaClient = prisma): Promise<{
  demoEmployeesTotal: number;
  departmentBreakdown: Record<string, number>;
}> {
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.DEPLOYMENT_ENV === 'production' ||
    process.env.DEPLOYMENT_ENV === 'staging'
  ) {
    throw new Error('Refusing to seed demo dataset in staging or production environment');
  }
  if (process.env.SEED_DEMO_DATA !== 'true') {
    throw new Error('Set SEED_DEMO_DATA=true explicitly to load the 103 synthetic demo employees');
  }

  await runCoreSeed(client);

  const departments = await client.department.findMany({
    where: { code: { in: ['DEPT_01', 'DEPT_02', 'DEPT_03', 'DEPT_04', 'DEPT_05'] } },
    orderBy: { sortOrder: 'asc' },
  });
  if (departments.length !== 5) {
    throw new Error('Expected 5 placeholder departments before seeding 103 demo employees');
  }

  const defaultPos = await client.position.findUniqueOrThrow({ where: { code: 'POS_OFFICER' } });
  const headPos = await client.position.findUniqueOrThrow({ where: { code: 'POS_DEPT_HEAD' } });

  const breakdown: Record<string, number> = {};
  for (const dept of departments) breakdown[dept.code] = 0;

  const deptHeadIds = new Map<string, string>();
  const now = new Date();

  for (let i = 1; i <= 103; i += 1) {
    const padded = String(i).padStart(3, '0');
    const dept = departments[(i - 1) % departments.length]!;
    const isDeptHead = i <= 5;
    const ageYears = 23 + ((i * 3) % 36);
    const serviceYears = (i - 1) % 12;
    const dob = new Date(Date.UTC(now.getUTCFullYear() - ageYears, i % 12, 1 + (i % 25)));
    const hireDate = new Date(
      Date.UTC(now.getUTCFullYear() - serviceYears, (i * 2) % 12, 1 + (i % 20)),
    );
    const empStatus =
      i % 29 === 0
        ? EmploymentStatus.PROBATION
        : i % 41 === 0
          ? EmploymentStatus.ON_LEAVE
          : EmploymentStatus.ACTIVE;

    const emp = await client.employee.upsert({
      where: { employeeCode: `DEMO-EMP-${padded}` },
      update: {
        fullNameLo: `ພະນັກງານທົດລອງ ${padded}`,
        fullNameEn: `Demo Staff ${padded}`,
        workEmail: `demo.emp.${padded}@lhse.demo.invalid`,
        departmentId: dept.id,
        positionId: isDeptHead ? headPos.id : defaultPos.id,
        employmentStatus: empStatus,
        gender: i % 2 === 0 ? Gender.FEMALE : Gender.MALE,
        dateOfBirth: dob,
        hireDate,
        managerId: isDeptHead ? null : (deptHeadIds.get(dept.id) ?? null),
        isDemoRecord: true,
      },
      create: {
        employeeCode: `DEMO-EMP-${padded}`,
        fullNameLo: `ພະນັກງານທົດລອງ ${padded}`,
        fullNameEn: `Demo Staff ${padded}`,
        workEmail: `demo.emp.${padded}@lhse.demo.invalid`,
        departmentId: dept.id,
        positionId: isDeptHead ? headPos.id : defaultPos.id,
        employmentStatus: empStatus,
        gender: i % 2 === 0 ? Gender.FEMALE : Gender.MALE,
        dateOfBirth: dob,
        hireDate,
        managerId: isDeptHead ? null : (deptHeadIds.get(dept.id) ?? null),
        isDemoRecord: true,
      },
    });

    if (isDeptHead) {
      deptHeadIds.set(dept.id, emp.id);
      await client.department.updateMany({
        where: { id: dept.id, headEmployeeId: null },
        data: { headEmployeeId: emp.id },
      });
    }

    if (i <= 20) {
      const expiresSoon = i % 3 === 0;
      const endDate = expiresSoon
        ? new Date(now.getTime() + (7 + i) * 86_400_000)
        : new Date(now.getTime() + 365 * 86_400_000);
      await client.employeeContract.upsert({
        where: { contractNo: `DEMO-CTR-${padded}` },
        update: {
          employeeId: emp.id,
          contractType: ContractType.FIXED_TERM,
          startDate: hireDate,
          endDate,
          status: expiresSoon ? ContractStatus.EXPIRING_SOON : ContractStatus.ACTIVE,
        },
        create: {
          employeeId: emp.id,
          contractNo: `DEMO-CTR-${padded}`,
          contractType: ContractType.FIXED_TERM,
          startDate: hireDate,
          endDate,
          status: expiresSoon ? ContractStatus.EXPIRING_SOON : ContractStatus.ACTIVE,
        },
      });
    }

    breakdown[dept.code] = (breakdown[dept.code] ?? 0) + 1;
  }

  // Generate clean synthetic attendance snapshots & shift links for demo employees ONLY.
  const demoEmployees = await client.employee.findMany({
    where: { isDemoRecord: true, deletedAt: null },
    select: { id: true, departmentId: true, employmentStatus: true },
  });
  const defaultShift = await client.shift.findFirst({
    where: { isActive: true, deletedAt: null },
    orderBy: { createdAt: 'asc' },
  });
  if (defaultShift && demoEmployees.length > 0) {
    const existingDemoShifts = await client.employeeShift.count({
      where: { employeeId: { in: demoEmployees.map((e) => e.id) } },
    });
    if (existingDemoShifts === 0) {
      await client.employeeShift.createMany({
        data: demoEmployees.map((e) => ({
          employeeId: e.id,
          workScheduleId: defaultShift.workScheduleId,
          shiftId: defaultShift.id,
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          note: 'Demo 103 baseline shift link',
        })),
      });
    }

    const dailyRows: Array<{
      employeeId: string;
      attendanceDate: Date;
      departmentIdSnapshot: string;
      workScheduleId: string;
      shiftId: string;
      breakMinutes: number;
      workedMinutes: number;
      regularMinutes: number;
      lateMinutes: number;
      overtimeMinutes: number;
      rawPunchCount: number;
      dedupedPunchCount: number;
      status: AttendanceStatus;
      isScheduled: boolean;
      hasApprovedLeave: boolean;
      isBusinessTrip: boolean;
      notes: string;
    }> = [];
    for (let d = 1; d <= 5; d += 1) {
      const workDate = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - d),
      );
      for (let idx = 0; idx < demoEmployees.length; idx += 1) {
        const emp = demoEmployees[idx]!;
        let status: AttendanceStatus = AttendanceStatus.PRESENT;
        let lateMinutes = 0;
        if (emp.employmentStatus === EmploymentStatus.ON_LEAVE || (idx + d) % 19 === 0) {
          status = AttendanceStatus.LEAVE;
        } else if ((idx + d) % 23 === 0) {
          status = AttendanceStatus.MISSING_PUNCH;
        } else if ((idx + d) % 17 === 0) {
          status = AttendanceStatus.BUSINESS_TRIP;
        } else if ((idx + d) % 11 === 0) {
          status = AttendanceStatus.LATE;
          lateMinutes = 20;
        } else if ((idx + d) % 31 === 0) {
          status = AttendanceStatus.ABSENT;
        }
        const workedMinutes =
          status === AttendanceStatus.PRESENT ||
          status === AttendanceStatus.LATE ||
          status === AttendanceStatus.BUSINESS_TRIP
            ? 480 - lateMinutes
            : 0;
        dailyRows.push({
          employeeId: emp.id,
          attendanceDate: workDate,
          departmentIdSnapshot: emp.departmentId,
          workScheduleId: defaultShift.workScheduleId,
          shiftId: defaultShift.id,
          breakMinutes: workedMinutes > 0 ? defaultShift.breakMinutes : 0,
          workedMinutes,
          regularMinutes: workedMinutes,
          lateMinutes,
          overtimeMinutes: status === AttendanceStatus.PRESENT && idx % 13 === 0 ? 45 : 0,
          rawPunchCount: workedMinutes > 0 ? 2 : status === AttendanceStatus.MISSING_PUNCH ? 1 : 0,
          dedupedPunchCount:
            workedMinutes > 0 ? 2 : status === AttendanceStatus.MISSING_PUNCH ? 1 : 0,
          status,
          isScheduled: true,
          hasApprovedLeave: status === AttendanceStatus.LEAVE,
          isBusinessTrip: status === AttendanceStatus.BUSINESS_TRIP,
          notes: 'Demo synthetic attendance record',
        });
      }
    }
    await client.attendanceDaily.createMany({
      data: dailyRows,
      skipDuplicates: true,
    });
  }

  const demoEmployeesTotal = await client.employee.count({ where: { isDemoRecord: true } });
  return { demoEmployeesTotal, departmentBreakdown: breakdown };
}

if (require.main === module) {
  runDemo103Seed()
    .then((res) => {
      console.warn('[seed:demo] Demo 103-employee seed completed:', JSON.stringify(res));
    })
    .catch((err) => {
      console.error('[seed:demo] Aborted:', err instanceof Error ? err.message : err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
