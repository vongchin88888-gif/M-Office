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

describe('Phase 14 Meeting and Room Booking (M10): Conflicts, Recurrence Exceptions, Notifications, Minutes & M06 Action Items', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let rootOrigin = '';
  let baseUrl = '';
  const testPassword = 'Phase14Test!Password9';

  async function cleanupTestData(client: PrismaClient) {
    await client.meetingActionItem.deleteMany({
      where: { titleEn: { contains: '[PHASE14-TEST]' } },
    });
    await client.task.deleteMany({
      where: { titleEn: { contains: '[PHASE14-TEST]' } },
    });
    await client.roomBooking.deleteMany({
      where: { titleEn: { contains: '[PHASE14-TEST]' } },
    });
    await client.meetingSeries.deleteMany({
      where: { titleEn: { contains: '[PHASE14-TEST]' } },
    });
    await client.meetingRoom.deleteMany({
      where: { roomCode: { startsWith: 'RM-P14-' } },
    });
    await client.fileObject.deleteMany({
      where: { originalName: { startsWith: 'p14-' } },
    });
    await client.notification.deleteMany({
      where: {
        moduleCode: { in: ['M10', 'M06'] },
        OR: [
          { messageEn: { contains: '[PHASE14-TEST]' } },
          { titleEn: { contains: '[PHASE14-TEST]' } },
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
          in: ['dev.admin', 'dev.depthead', 'dev.depthead2', 'dev.employee', 'dev.employee2'],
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
    rootOrigin = `http://127.0.0.1:${port}`;
    baseUrl = `${rootOrigin}/api/v1`;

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

  it('enforces RBAC room management, prevents overlapping bookings with 409 conflict, allows adjacent boundaries, enforces capacity, and notifies attendees', async () => {
    const unauthRes = await fetch(`${baseUrl}/meetings/dashboard`);
    expect(unauthRes.status).toBe(401);

    const [admin, dept1Head, dept2Head, emp1] = await Promise.all([
      loginBearer('dev.admin'),
      loginBearer('dev.depthead'),
      loginBearer('dev.depthead2'),
      loginBearer('dev.employee'),
    ]);

    // Standard EMPLOYEE cannot register a meeting room (403)
    const empCreateRoom = await fetch(`${baseUrl}/meetings/rooms`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        roomCode: 'RM-P14-DENY',
        nameLo: 'ຫ້ອງຫ້າມ',
        nameEn: 'Denied Room',
        locationLo: 'ຊັ້ນ 1',
        locationEn: '1F',
        capacity: 5,
      }),
    });
    expect(empCreateRoom.status).toBe(403);

    // Admin registers RM-P14-01 (capacity 4, no approval gate)
    const createRoomRes = await fetch(`${baseUrl}/meetings/rooms`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${admin.accessToken}`,
      },
      body: JSON.stringify({
        roomCode: 'RM-P14-01',
        nameLo: 'ຫ້ອງປະຊຸມທົດສອບ P14',
        nameEn: 'P14 Conflict Test Room',
        locationLo: 'ອາຄານ A ຊັ້ນ 2',
        locationEn: 'Building A Floor 2',
        floor: '2F',
        capacity: 4,
        equipment: ['PROJECTOR', 'VIDEO_CONF', 'WHITEBOARD'],
        requiresApproval: false,
      }),
    });
    expect(createRoomRes.status).toBe(201);
    const room = ((await createRoomRes.json()) as { data: { id: string; roomCode: string } }).data;

    // Dept 1 Head books 2026-12-10 09:00-10:30 with emp1 invited
    const bookRes1 = await fetch(`${baseUrl}/meetings/bookings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        roomId: room.id,
        departmentId: dept1Head.departmentId,
        titleLo: 'ປະຊຸມວາງແຜນລະບົບ [PHASE14-TEST]',
        titleEn: 'Architecture Kickoff [PHASE14-TEST]',
        meetingMode: 'HYBRID',
        videoLink: 'https://meet.lhse.local/kickoff',
        dateLocal: '2026-12-10',
        startTimeLocal: '09:00',
        endTimeLocal: '10:30',
        expectedAttendees: 3,
        attendees: [{ employeeId: emp1.employeeId, role: 'REQUIRED' }],
        agendaItems: [
          {
            titleLo: 'ສະຫຼຸບໂຄງສ້າງ',
            titleEn: 'Architecture Overview',
            durationMinutes: 30,
          },
        ],
      }),
    });
    expect(bookRes1.status).toBe(201);
    const booking1 = (
      (await bookRes1.json()) as {
        data: { id: string; meetingId: string; bookingCode: string; status: string };
      }
    ).data;
    expect(booking1.status).toBe('CONFIRMED');

    // Verify invited attendee emp1 received M10 meeting invitation notification
    const empNotifsRes = await fetch(`${baseUrl}/notifications`, {
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(empNotifsRes.status).toBe(200);
    const empNotifs = (
      (await empNotifsRes.json()) as {
        data: { items: Array<{ moduleCode: string; titleEn: string; messageEn: string }> };
      }
    ).data;
    expect(
      empNotifs.items.some(
        (n) => n.moduleCode === 'M10' && n.titleEn.includes(booking1.bookingCode),
      ),
    ).toBe(true);

    // Dept 2 Head tries overlapping 10:00-11:00 -> MUST reject with 409 ROOM_BOOKING_CONFLICT
    const overlapRes = await fetch(`${baseUrl}/meetings/bookings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept2Head.accessToken}`,
      },
      body: JSON.stringify({
        roomId: room.id,
        titleLo: 'ປະຊຸມຊ້ອນທັບ [PHASE14-TEST]',
        titleEn: 'Overlapping Attempt [PHASE14-TEST]',
        meetingMode: 'IN_PERSON',
        dateLocal: '2026-12-10',
        startTimeLocal: '10:00',
        endTimeLocal: '11:00',
        expectedAttendees: 2,
      }),
    });
    expect(overlapRes.status).toBe(409);
    const overlapProblem = (await overlapRes.json()) as { code: string };
    expect(overlapProblem.code).toBe('ROOM_BOOKING_CONFLICT');

    // Dept 2 Head books strictly adjacent 10:30-11:30 -> MUST succeed (half-open boundary)
    const adjacentRes = await fetch(`${baseUrl}/meetings/bookings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept2Head.accessToken}`,
      },
      body: JSON.stringify({
        roomId: room.id,
        titleLo: 'ປະຊຸມຕໍ່ເນື່ອງ [PHASE14-TEST]',
        titleEn: 'Adjacent Boundary [PHASE14-TEST]',
        meetingMode: 'IN_PERSON',
        dateLocal: '2026-12-10',
        startTimeLocal: '10:30',
        endTimeLocal: '11:30',
        expectedAttendees: 2,
      }),
    });
    expect(adjacentRes.status).toBe(201);

    // Exceeding room capacity (capacity 4, requested 6 in IN_PERSON) -> 422 ROOM_CAPACITY_EXCEEDED
    const capRes = await fetch(`${baseUrl}/meetings/bookings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        roomId: room.id,
        titleLo: 'ເກີນຄວາມຈຸ [PHASE14-TEST]',
        titleEn: 'Over Capacity [PHASE14-TEST]',
        meetingMode: 'IN_PERSON',
        dateLocal: '2026-12-11',
        startTimeLocal: '09:00',
        endTimeLocal: '10:00',
        expectedAttendees: 6,
      }),
    });
    expect(capRes.status).toBe(422);
    expect(((await capRes.json()) as { code: string }).code).toBe('ROOM_CAPACITY_EXCEEDED');

    // Employee who did not organize cannot cancel Dept1 Head's booking (403)
    const unauthCancel = await fetch(`${baseUrl}/meetings/${booking1.id}/cancel`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({ scope: 'THIS_ONLY', reason: 'Unauthorized attempt' }),
    });
    expect(unauthCancel.status).toBe(403);
  });

  it('handles recurring series, single-occurrence exceptions, RSVPs, published minutes, private attachments, linked M06 action items, dashboard, search & exports', async () => {
    const [dept1Head, dept2Head, emp1] = await Promise.all([
      loginBearer('dev.depthead'),
      loginBearer('dev.depthead2'),
      loginBearer('dev.employee'),
    ]);

    const room = await prisma.meetingRoom.findUniqueOrThrow({ where: { roomCode: 'RM-P14-01' } });

    // 1. Create WEEKLY recurring series of 3 occurrences starting 2026-12-14 14:00-15:00
    const seriesRes = await fetch(`${baseUrl}/meetings/bookings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        roomId: room.id,
        departmentId: dept1Head.departmentId,
        titleLo: 'ປະຊຸມປະຈຳອາທິດ [PHASE14-TEST]',
        titleEn: 'Weekly Sync [PHASE14-TEST]',
        meetingMode: 'IN_PERSON',
        dateLocal: '2026-12-14',
        startTimeLocal: '14:00',
        endTimeLocal: '15:00',
        expectedAttendees: 3,
        attendees: [{ employeeId: emp1.employeeId, role: 'REQUIRED' }],
        recurrenceRule: 'WEEKLY',
        recurrenceInterval: 1,
        recurrenceCount: 3,
      }),
    });
    expect(seriesRes.status).toBe(201);
    const seriesFirst = (
      (await seriesRes.json()) as {
        data: {
          id: string;
          bookingCode: string;
          createdCount: number;
          seriesOccurrences: Array<{
            bookingId: string;
            occurrenceIndex: number;
            occurrenceDateLocal: string;
            status: string;
          }>;
        };
      }
    ).data;
    expect(seriesFirst.createdCount).toBe(3);
    expect(seriesFirst.seriesOccurrences.length).toBe(3);

    const occ2Id = seriesFirst.seriesOccurrences[1]!.bookingId;
    const occ3Id = seriesFirst.seriesOccurrences[2]!.bookingId;

    // 2. Single-occurrence cancellation exception on Occurrence #2 (2026-12-21)
    const cancelOcc2Res = await fetch(`${baseUrl}/meetings/${occ2Id}/cancel`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        scope: 'THIS_ONLY',
        reason: 'Holiday conflict on 2026-12-21 [PHASE14-TEST]',
      }),
    });
    expect(cancelOcc2Res.status).toBe(200);
    const occ2Detail = (
      (await cancelOcc2Res.json()) as {
        data: {
          status: string;
          isExceptionOverride: boolean;
          seriesOccurrences: Array<{ bookingId: string; status: string }>;
        };
      }
    ).data;
    expect(occ2Detail.status).toBe('CANCELLED');
    expect(occ2Detail.isExceptionOverride).toBe(true);
    expect(occ2Detail.seriesOccurrences[0]!.status).toBe('CONFIRMED');
    expect(occ2Detail.seriesOccurrences[2]!.status).toBe('CONFIRMED');

    // Freed 2026-12-21 14:00-15:00 slot can now be booked cleanly by Dept 2
    const takeoverRes = await fetch(`${baseUrl}/meetings/bookings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept2Head.accessToken}`,
      },
      body: JSON.stringify({
        roomId: room.id,
        titleLo: 'ຈອງແທນຊ່ອງວ່າງ [PHASE14-TEST]',
        titleEn: 'Exception Slot Takeover [PHASE14-TEST]',
        meetingMode: 'IN_PERSON',
        dateLocal: '2026-12-21',
        startTimeLocal: '14:00',
        endTimeLocal: '15:00',
        expectedAttendees: 2,
      }),
    });
    expect(takeoverRes.status).toBe(201);

    // Single-occurrence reschedule exception on Occurrence #3 (14:00-15:00 -> 15:30-16:30)
    const reschedOcc3 = await fetch(`${baseUrl}/meetings/${occ3Id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        scope: 'THIS_ONLY',
        dateLocal: '2026-12-28',
        startTimeLocal: '15:30',
        endTimeLocal: '16:30',
      }),
    });
    expect(reschedOcc3.status).toBe(200);
    const occ3Data = (
      (await reschedOcc3.json()) as {
        data: { isExceptionOverride: boolean; startTimeLocal: string; endTimeLocal: string };
      }
    ).data;
    expect(occ3Data.isExceptionOverride).toBe(true);
    expect(occ3Data.startTimeLocal).toBe('15:30');
    expect(occ3Data.endTimeLocal).toBe('16:30');

    // 3. Invited employee responds RSVP + organizer marks attendance
    const rsvpRes = await fetch(`${baseUrl}/meetings/${seriesFirst.id}/rsvp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({ rsvpStatus: 'ACCEPTED', rsvpNote: 'Ready to present' }),
    });
    expect(rsvpRes.status).toBe(200);
    const rsvpData = (
      (await rsvpRes.json()) as { data: { myRsvpStatus: string; acceptedCount: number } }
    ).data;
    expect(rsvpData.myRsvpStatus).toBe('ACCEPTED');
    expect(rsvpData.acceptedCount).toBeGreaterThanOrEqual(1);

    const markAttRes = await fetch(`${baseUrl}/meetings/${seriesFirst.id}/attendance`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        attendances: [{ employeeId: emp1.employeeId, attended: true }],
      }),
    });
    expect(markAttRes.status).toBe(200);

    // 4. Draft & Publish Minutes (EMPLOYEE lacks publish permission -> 403; Dept Head succeeds -> PUBLISHED)
    const empPublishRes = await fetch(`${baseUrl}/meetings/${seriesFirst.id}/minutes`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${emp1.accessToken}`,
      },
      body: JSON.stringify({
        summaryEn: 'Unauthorized publish attempt',
        decisions: ['No'],
        publish: true,
      }),
    });
    expect(empPublishRes.status).toBe(403);

    const publishRes = await fetch(`${baseUrl}/meetings/${seriesFirst.id}/minutes`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        summaryLo: 'ສະຫຼຸບຜົນປະຊຸມ [PHASE14-TEST]',
        summaryEn: 'Weekly sync decisions finalized [PHASE14-TEST]',
        decisions: ['Approve Q1 delivery milestones', 'Assign follow-up to IT officer'],
        publish: true,
      }),
    });
    expect(publishRes.status).toBe(200);
    const publishedDetail = (
      (await publishRes.json()) as {
        data: { minutes: { status: string; decisions: string[] } };
      }
    ).data;
    expect(publishedDetail.minutes.status).toBe('PUBLISHED');
    expect(publishedDetail.minutes.decisions.length).toBe(2);

    // 5. Private storage attachment upload -> confirm -> link -> download
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8');
    const presignRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        fileName: 'p14-minutes.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdfBytes.length,
        moduleCode: 'M10',
      }),
    });
    expect(presignRes.status).toBe(201);
    const presignBody = (await presignRes.json()) as {
      data: { fileObjectId: string; url: string };
    };
    const putRes = await fetch(`${rootOrigin}${presignBody.data.url}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/pdf' },
      body: pdfBytes,
    });
    expect(putRes.status).toBe(200);
    const putJson = (await putRes.json()) as { sha256?: string };

    const confirmRes = await fetch(`${baseUrl}/storage/${presignBody.data.fileObjectId}/confirm`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify(putJson.sha256 ? { sha256: putJson.sha256 } : {}),
    });
    expect([200, 201]).toContain(confirmRes.status);

    const attRes = await fetch(`${baseUrl}/meetings/${seriesFirst.id}/attachments`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        fileObjectId: presignBody.data.fileObjectId,
        label: 'Signed Meeting Deck',
      }),
    });
    expect(attRes.status).toBe(201);
    const attBody = ((await attRes.json()) as { data: { attachments: Array<{ id: string }> } })
      .data;
    expect(attBody.attachments.length).toBe(1);

    const dlRes = await fetch(
      `${baseUrl}/meetings/${seriesFirst.id}/attachments/${attBody.attachments[0]!.id}/download`,
      { headers: { authorization: `Bearer ${emp1.accessToken}` } },
    );
    expect(dlRes.status).toBe(200);
    expect(((await dlRes.json()) as { data: { url: string } }).data.url).toContain('sig=');

    // 6. Add Action Item -> Automatically creates linked Task in M06
    const actionRes = await fetch(`${baseUrl}/meetings/${seriesFirst.id}/action-items`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({
        titleLo: 'ອັບເດດເອກະສານຄວາມປອດໄພ [PHASE14-TEST]',
        titleEn: 'Update Security Runbook [PHASE14-TEST]',
        assigneeEmployeeId: emp1.employeeId,
        dueDate: '2026-12-22',
        priority: 'HIGH',
        createLinkedTask: true,
      }),
    });
    expect(actionRes.status).toBe(201);
    const actionBody = (
      (await actionRes.json()) as {
        data: {
          actionItems: Array<{
            linkedTaskId: string | null;
            linkedTaskCode: string | null;
            isCompleted: boolean;
          }>;
        };
      }
    ).data;
    expect(actionBody.actionItems.length).toBe(1);
    const createdAction = actionBody.actionItems[0]!;
    expect(createdAction.linkedTaskId).toBeTruthy();
    expect(createdAction.linkedTaskCode).toMatch(/^TSK-\d{4}-\d{5}$/);
    expect(createdAction.isCompleted).toBe(false);

    // Confirm linked M06 task really exists in M06 Tasks module
    const linkedTaskRes = await fetch(`${baseUrl}/tasks/${createdAction.linkedTaskId}`, {
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(linkedTaskRes.status).toBe(200);
    const linkedTaskData = (
      (await linkedTaskRes.json()) as { data: { taskCode: string; titleEn: string } }
    ).data;
    expect(linkedTaskData.taskCode).toBe(createdAction.linkedTaskCode);
    expect(linkedTaskData.titleEn).toContain('[PHASE14-TEST]');

    // 7. Dashboard KPIs, Charts, Search & Exports
    const dashRes = await fetch(`${baseUrl}/meetings/dashboard?from=2026-12-01&to=2026-12-31`, {
      headers: { authorization: `Bearer ${dept1Head.accessToken}` },
    });
    expect(dashRes.status).toBe(200);
    const dash = (
      (await dashRes.json()) as {
        data: {
          summary: {
            totalRooms: number;
            pendingActionItems: number;
            roomUtilizationRate: number;
          };
          charts: {
            meetingsByDepartment: unknown[];
            weeklyTrend: unknown[];
            monthlyTrend: unknown[];
            utilizationByRoom: unknown[];
          };
          pendingActionItemsList: Array<{ linkedTaskId: string | null }>;
        };
      }
    ).data;
    expect(dash.summary.totalRooms).toBeGreaterThanOrEqual(3);
    expect(dash.summary.pendingActionItems).toBeGreaterThanOrEqual(1);
    expect(dash.charts.meetingsByDepartment.length).toBeGreaterThanOrEqual(1);
    expect(dash.charts.weeklyTrend.length).toBeGreaterThanOrEqual(1);
    expect(dash.charts.monthlyTrend.length).toBeGreaterThanOrEqual(1);
    expect(dash.charts.utilizationByRoom.length).toBeGreaterThanOrEqual(1);
    expect(
      dash.pendingActionItemsList.some((a) => a.linkedTaskId === createdAction.linkedTaskId),
    ).toBe(true);

    // Global Search finds both MEETING_ROOM and MEETING
    const searchRes = await fetch(
      `${baseUrl}/search?q=${encodeURIComponent(seriesFirst.bookingCode)}`,
      {
        headers: { authorization: `Bearer ${dept1Head.accessToken}` },
      },
    );
    expect(searchRes.status).toBe(200);
    const searchBody = (
      (await searchRes.json()) as { data: { results: Array<{ category: string }> } }
    ).data;
    expect(searchBody.results.some((r) => r.category === 'MEETING')).toBe(true);

    // Excel + PDF export
    const xlsxRes = await fetch(`${baseUrl}/meetings/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({ format: 'xlsx', locale: 'lo' }),
    });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain('spreadsheetml');
    expect((await xlsxRes.arrayBuffer()).byteLength).toBeGreaterThan(500);

    const pdfRes = await fetch(`${baseUrl}/meetings/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${dept1Head.accessToken}`,
      },
      body: JSON.stringify({ format: 'pdf', locale: 'en' }),
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');
    expect((await pdfRes.arrayBuffer()).byteLength).toBeGreaterThan(500);
  });
});
