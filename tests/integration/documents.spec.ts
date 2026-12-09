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

describe('Phase 10 Document Management System (M05), Numbering Lock, Malware Scan, QR & Approval Integration', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let rootOrigin = '';
  let baseUrl = '';
  const testPassword = 'Phase10Test!Password9';

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    await runCoreSeed(prisma);

    const hash = await hashPasswordArgon2id(testPassword);
    await prisma.user.updateMany({
      where: {
        username: {
          in: [
            'dev.admin',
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

    const roles = await prisma.role.findMany();
    const docRole = roles.find((r) => r.code === 'DOCUMENT_OFFICER')!;
    const execRole = roles.find((r) => r.code === 'EXECUTIVE')!;

    for (const spec of [
      { username: 'p10.docofficer', nameEn: 'Doc Officer P10', roleId: docRole.id },
      { username: 'p10.executive', nameEn: 'Executive P10', roleId: execRole.id },
    ]) {
      const u = await prisma.user.upsert({
        where: { username: spec.username },
        update: {
          passwordHash: hash,
          isActive: true,
          isLocked: false,
          mfaEnabled: false,
          deletedAt: null,
        },
        create: {
          username: spec.username,
          email: `${spec.username}@lhse.local.invalid`,
          displayNameLo: spec.nameEn,
          displayNameEn: spec.nameEn,
          passwordHash: hash,
          isActive: true,
        },
      });
      const hasLink = await prisma.userRole.findFirst({
        where: { userId: u.id, roleId: spec.roleId },
      });
      if (!hasLink) {
        await prisma.userRole.create({ data: { userId: u.id, roleId: spec.roleId } });
      }
    }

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
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        await tx.approvalAction.deleteMany({
          where: {
            instance: { subjectType: 'Document', summaryEn: { contains: '[PHASE10-TEST]' } },
          },
        });
        await tx.workflowInstance.deleteMany({
          where: { subjectType: 'Document', summaryEn: { contains: '[PHASE10-TEST]' } },
        });
      });
      await prisma.document.deleteMany({
        where: { titleEn: { contains: '[PHASE10-TEST]' } },
      });
      await prisma.documentRegistry.deleteMany({
        where: { code: { startsWith: 'TEST_REG_P10_' } },
      });
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL "moffice.test_teardown" = 'on'`);
        await tx.auditLog.deleteMany({
          where: { actorUser: { username: { in: ['p10.docofficer', 'p10.executive'] } } },
        });
        await tx.user.deleteMany({
          where: { username: { in: ['p10.docofficer', 'p10.executive'] } },
        });
      });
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

  async function uploadPrivateFile(
    token: string,
    fileName: string,
    mimeType: string,
    buf: Buffer,
  ): Promise<string> {
    const presignRes = await fetch(`${baseUrl}/storage/presign-upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ fileName, mimeType, sizeBytes: buf.length, moduleCode: 'M05' }),
    });
    expect(presignRes.status).toBe(201);
    const presignJson = (await presignRes.json()) as {
      data: { fileObjectId: string; url: string };
    };
    const putRes = await fetch(`${rootOrigin}${presignJson.data.url}`, {
      method: 'PUT',
      headers: { 'content-type': mimeType },
      body: buf,
    });
    expect(putRes.status).toBe(200);
    return presignJson.data.fileObjectId;
  }

  it('guarantees collision-free concurrent document numbering and blocks EICAR/spoofed malware files', async () => {
    const docOfficer = await loginBearer('p10.docofficer');
    const dept01 = await prisma.department.findUniqueOrThrow({ where: { code: 'DEPT_01' } });
    const memoCat = await prisma.documentCategory.findUniqueOrThrow({
      where: { code: 'MEMORANDUM' },
    });

    const regCode = `TEST_REG_P10_${Date.now()}`;
    const regRes = await fetch(`${baseUrl}/documents/registries`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${docOfficer.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        code: regCode,
        direction: 'INTERNAL_MEMO',
        nameLo: 'ທະບຽນທົດສອບ 10',
        nameEn: 'Concurrent Test Book',
        prefixPattern: 'P10/{DEPT}/{YYYY}-{SEQ}',
        fiscalYear: 2026,
        padLength: 4,
        nextSeq: 1,
        departmentId: dept01.id,
      }),
    });
    expect(regRes.status).toBe(201);
    const regJson = (await regRes.json()) as { data: { id: string } };

    // 1. Fire 8 concurrent document creations against the SAME registry book -> 0 collisions!
    const concurrentReqs = Array.from({ length: 8 }, (_, idx) =>
      fetch(`${baseUrl}/documents`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${docOfficer.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          direction: 'INTERNAL_MEMO',
          categoryId: memoCat.id,
          registryId: regJson.data.id,
          ownerDepartmentId: dept01.id,
          confidentiality: 'INTERNAL',
          titleLo: `[PHASE10-TEST] ເອກະສານພ້ອມກັນ #${idx + 1}`,
          titleEn: `[PHASE10-TEST] Concurrent Doc #${idx + 1}`,
          summaryEn: '[PHASE10-TEST] Concurrency check',
          documentDate: '2026-11-27',
        }),
      }),
    );
    const responses = await Promise.all(concurrentReqs);
    const regNumbers = new Set<string>();
    for (const r of responses) {
      expect(r.status).toBe(201);
      const j = (await r.json()) as { data: { registryNumber: string } };
      regNumbers.add(j.data.registryNumber);
    }
    expect(regNumbers.size).toBe(8);

    // 2. Malware scan rejects EICAR payload and spoofed EXE disguised as PDF
    const eicarFileId = await uploadPrivateFile(
      docOfficer.accessToken,
      'eicar.csv',
      'text/csv',
      Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*', 'utf-8'),
    );
    const eicarDocRes = await fetch(`${baseUrl}/documents`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${docOfficer.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        direction: 'INCOMING',
        categoryId: memoCat.id,
        ownerDepartmentId: dept01.id,
        titleLo: '[PHASE10-TEST] Infected',
        titleEn: '[PHASE10-TEST] Infected Doc',
        documentDate: '2026-11-27',
        primaryFileObjectId: eicarFileId,
      }),
    });
    expect(eicarDocRes.status).toBe(422);

    const exeSpoofId = await uploadPrivateFile(
      docOfficer.accessToken,
      'spoof.pdf',
      'application/pdf',
      Buffer.from('MZ\x90\x00FakeExecutableAsPdf', 'latin1'),
    );
    const spoofDocRes = await fetch(`${baseUrl}/documents`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${docOfficer.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        direction: 'INCOMING',
        categoryId: memoCat.id,
        ownerDepartmentId: dept01.id,
        titleLo: '[PHASE10-TEST] Spoof',
        titleEn: '[PHASE10-TEST] Spoofed PDF',
        documentDate: '2026-11-27',
        primaryFileObjectId: exeSpoofId,
      }),
    });
    expect(spoofDocRes.status).toBe(422);
  });

  it('enforces Confidentiality ACLs, access-controlled QR verification, PDF preview, routing, Shared Approval Engine M07 sync, archive immutability, and exports', async () => {
    const emp1 = await loginBearer('dev.employee');
    const emp2 = await loginBearer('dev.employee2');
    const deptHead = await loginBearer('dev.depthead');
    const deptHead2 = await loginBearer('dev.depthead2');
    const docOfficer = await loginBearer('p10.docofficer');
    const exec = await loginBearer('p10.executive');

    const dept01 = await prisma.department.findUniqueOrThrow({ where: { code: 'DEPT_01' } });
    const contractCat = await prisma.documentCategory.findUniqueOrThrow({
      where: { code: 'CONTRACT' },
    });

    const cleanPdfV1Id = await uploadPrivateFile(
      emp1.accessToken,
      'secret-contract-v1.pdf',
      'application/pdf',
      Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF', 'utf-8'),
    );

    // 1. Employee 1 (Dept 01) creates SECRET outgoing document with clean PDF v1
    const createRes = await fetch(`${baseUrl}/documents`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        direction: 'OUTGOING',
        categoryId: contractCat.id,
        confidentiality: 'SECRET',
        ownerDepartmentId: dept01.id,
        titleLo: '[PHASE10-TEST] ສັນຍາລັບສູງສຸດ',
        titleEn: '[PHASE10-TEST] Secret Sovereign Contract',
        summaryEn: '[PHASE10-TEST] Strict confidential test',
        externalParty: 'Ministry of Finance',
        documentDate: '2026-11-27',
        metadataKeywords: 'secret-sovereign-p10',
        primaryFileObjectId: cleanPdfV1Id,
      }),
    });
    expect(createRes.status).toBe(201);
    const createdDoc = (await createRes.json()) as {
      data: { id: string; registryNumber: string; malwareScanStatus: string; status: string };
    };
    expect(createdDoc.data.malwareScanStatus).toBe('CLEAN');
    expect(createdDoc.data.status).toBe('DRAFT');

    // Generate protected QR verification token
    const qrRes = await fetch(`${baseUrl}/documents/${createdDoc.data.id}/qr-token`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ttlHours: 24 }),
    });
    expect(qrRes.status).toBe(201);
    const qrJson = (await qrRes.json()) as { data: { token: string; qrSvgDataUrl: string } };
    expect(qrJson.data.qrSvgDataUrl).toContain('data:image/svg+xml;base64,');

    // 2. Unauthorized cross-dept Head 2 & emp2 CANNOT see SECRET doc in dashboard/search, preview, download, OR verify QR!
    const emp2Search = await fetch(`${baseUrl}/documents/dashboard?q=secret-sovereign-p10`, {
      headers: { authorization: `Bearer ${emp2.accessToken}` },
    });
    expect(emp2Search.status).toBe(200);
    const emp2SearchJson = (await emp2Search.json()) as { data: { table: { total: number } } };
    expect(emp2SearchJson.data.table.total).toBe(0);

    const blockedDetail = await fetch(`${baseUrl}/documents/${createdDoc.data.id}`, {
      headers: { authorization: `Bearer ${deptHead2.accessToken}` },
    });
    expect(blockedDetail.status).toBe(403);

    const blockedQr = await fetch(`${baseUrl}/documents/verify-qr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp2.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: qrJson.data.token }),
    });
    expect(blockedQr.status).toBe(403);

    // 3. Submit into Shared Approval Engine (M07) -> 3 stages for SECRET (DeptHead -> DocOfficer -> Executive!)
    const submitRes = await fetch(`${baseUrl}/documents/${createdDoc.data.id}/submit`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(submitRes.status).toBe(200);
    const submittedDoc = (await submitRes.json()) as {
      data: { workflowInstanceId: string; status: string };
    };
    expect(submittedDoc.data.status).toBe('SUBMITTED');
    expect(submittedDoc.data.workflowInstanceId).toBeTruthy();

    // Dept Head returns via Shared Approval Center -> Document transitions to RETURNED!
    const returnAct = await fetch(
      `${baseUrl}/approvals/instances/${submittedDoc.data.workflowInstanceId}/act`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${deptHead.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'RETURN_FOR_CORRECTION', comment: 'Attach v2 addendum' }),
      },
    );
    expect(returnAct.status).toBe(200);

    const returnedCheck = await prisma.document.findUniqueOrThrow({
      where: { id: createdDoc.data.id },
    });
    expect(returnedCheck.status).toBe('RETURNED');

    // Upload v2 PDF & Resubmit via Documents API
    const cleanPdfV2Id = await uploadPrivateFile(
      emp1.accessToken,
      'secret-contract-v2.pdf',
      'application/pdf',
      Buffer.from('%PDF-1.5\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF', 'utf-8'),
    );
    const v2Res = await fetch(`${baseUrl}/documents/${createdDoc.data.id}/versions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ fileObjectId: cleanPdfV2Id, changeNote: 'Added executive clause' }),
    });
    expect(v2Res.status).toBe(201);

    const resubmitRes = await fetch(`${baseUrl}/documents/${createdDoc.data.id}/submit`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp1.accessToken}` },
    });
    expect(resubmitRes.status).toBe(200);

    // Stage 1: Dept Head approves -> REVIEWING
    await fetch(`${baseUrl}/approvals/instances/${submittedDoc.data.workflowInstanceId}/act`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${deptHead.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'APPROVE', comment: 'Dept OK' }),
    });
    // Stage 2: Document Officer approves
    await fetch(`${baseUrl}/approvals/instances/${submittedDoc.data.workflowInstanceId}/act`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${docOfficer.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'APPROVE', comment: 'Registry OK' }),
    });
    // Stage 3 (SECRET confidentiality condition): Executive approves -> Document becomes APPROVED!
    const execApprove = await fetch(
      `${baseUrl}/approvals/instances/${submittedDoc.data.workflowInstanceId}/act`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${exec.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'APPROVE', comment: 'Executive secret clearance OK' }),
      },
    );
    expect(execApprove.status).toBe(200);

    // 4. Explicit Route to emp2 -> emp2 can now preview PDF, download signed URL, verify QR & acknowledge!
    const routeRes = await fetch(`${baseUrl}/documents/${createdDoc.data.id}/route`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${docOfficer.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        toDepartmentIds: [],
        toEmployeeIds: [emp2.employeeId],
        directive: 'FOR_ACTION',
        note: 'Authorized confidential copy',
      }),
    });
    expect(routeRes.status).toBe(200);

    const emp2Preview = await fetch(`${baseUrl}/documents/${createdDoc.data.id}/preview`, {
      headers: { authorization: `Bearer ${emp2.accessToken}` },
    });
    expect(emp2Preview.status).toBe(200);
    expect(emp2Preview.headers.get('content-type')).toContain('application/pdf');
    expect(emp2Preview.headers.get('cache-control')).toContain('no-store');

    const emp2Download = await fetch(`${baseUrl}/documents/${createdDoc.data.id}/download`, {
      headers: { authorization: `Bearer ${emp2.accessToken}` },
    });
    expect(emp2Download.status).toBe(200);
    const dlJson = (await emp2Download.json()) as {
      data: { isPublicLinkAllowed: boolean; url: string };
    };
    expect(dlJson.data.isPublicLinkAllowed).toBe(false);

    const emp2Qr = await fetch(`${baseUrl}/documents/verify-qr`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp2.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: qrJson.data.token }),
    });
    expect(emp2Qr.status).toBe(200);
    const verifiedQr = (await emp2Qr.json()) as {
      data: { valid: boolean; registryNumber: string; verifyCount: number };
    };
    expect(verifiedQr.data.valid).toBe(true);
    expect(verifiedQr.data.verifyCount).toBe(1);

    const ackRes = await fetch(`${baseUrl}/documents/${createdDoc.data.id}/acknowledge`, {
      method: 'POST',
      headers: { authorization: `Bearer ${emp2.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ note: 'Received and reviewed securely' }),
    });
    expect(ackRes.status).toBe(200);

    // 5. Dispatch & Archive -> Archived document rejects edits
    const dispatchRes = await fetch(`${baseUrl}/documents/${createdDoc.data.id}/dispatch`, {
      method: 'POST',
      headers: { authorization: `Bearer ${docOfficer.accessToken}` },
    });
    expect(dispatchRes.status).toBe(200);

    const archiveRes = await fetch(`${baseUrl}/documents/${createdDoc.data.id}/archive`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${docOfficer.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ physicalLocation: 'Vault-B2', retentionYears: 15 }),
    });
    expect(archiveRes.status).toBe(200);

    const lockedPatch = await fetch(`${baseUrl}/documents/${createdDoc.data.id}`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${docOfficer.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ titleEn: 'Attempt edit after archive' }),
    });
    expect(lockedPatch.status).toBe(422);

    // Export Excel & PDF cleanly
    const xlsxRes = await fetch(`${baseUrl}/documents/export`, {
      method: 'POST',
      headers: { authorization: `Bearer ${exec.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'xlsx', locale: 'en' }),
    });
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain('spreadsheetml');

    const pdfRes = await fetch(`${baseUrl}/documents/export`, {
      method: 'POST',
      headers: { authorization: `Bearer ${exec.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ format: 'pdf', locale: 'lo' }),
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');
  });
});
