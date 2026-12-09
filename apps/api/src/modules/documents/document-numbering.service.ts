import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { DocumentDirection, Prisma } from '@moffice/database';

interface LockedRegistryRow {
  id: string;
  code: string;
  direction: DocumentDirection;
  prefix_pattern: string;
  fiscal_year: number;
  pad_length: number;
  next_seq: number;
}

@Injectable()
export class DocumentNumberingService {
  /**
   * Allocates a strictly collision-free configurable document registry number
   * inside the caller's PostgreSQL transaction using row-level `FOR UPDATE` locking.
   */
  async allocateNextNumberInTx(
    tx: Prisma.TransactionClient,
    params: {
      direction: DocumentDirection;
      documentDate: Date;
      departmentId: string;
      departmentCode: string;
      preferredRegistryId?: string | null;
    },
  ): Promise<{ registryId: string; registryNumber: string }> {
    const fiscalYear = Number(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Vientiane',
        year: 'numeric',
      }).format(params.documentDate),
    );

    let candidateId = params.preferredRegistryId ?? null;

    if (!candidateId) {
      const deptSpecific = await tx.documentRegistry.findFirst({
        where: {
          direction: params.direction,
          fiscalYear,
          departmentId: params.departmentId,
          isActive: true,
        },
        select: { id: true },
      });
      if (deptSpecific) {
        candidateId = deptSpecific.id;
      } else {
        const orgDefault = await tx.documentRegistry.findFirst({
          where: {
            direction: params.direction,
            fiscalYear,
            departmentId: null,
            isActive: true,
          },
          select: { id: true },
        });
        if (orgDefault) {
          candidateId = orgDefault.id;
        } else {
          // Auto-create fiscal-year default book cleanly if entering a new year
          const prefixByDir: Record<DocumentDirection, string> = {
            INCOMING: 'IN-{YYYY}-{SEQ}',
            OUTGOING: 'OUT-{YYYY}-{SEQ}',
            INTERNAL_MEMO: 'MEMO-{YYYY}-{SEQ}',
          };
          const shortCodeByDir: Record<DocumentDirection, string> = {
            INCOMING: 'IN',
            OUTGOING: 'OUT',
            INTERNAL_MEMO: 'MEMO',
          };
          try {
            const created = await tx.documentRegistry.create({
              data: {
                code: `REG_${shortCodeByDir[params.direction]}_${fiscalYear}`,
                direction: params.direction,
                nameLo: `ປຶ້ມທະບຽນ ${params.direction} ${fiscalYear}`,
                nameEn: `${params.direction} Register ${fiscalYear}`,
                prefixPattern: prefixByDir[params.direction],
                fiscalYear,
                padLength: 4,
                nextSeq: 1,
                departmentId: null,
                isActive: true,
              },
              select: { id: true },
            });
            candidateId = created.id;
          } catch {
            // Concurrent creation race won by another transaction -> query existing book
            const fallback = await tx.documentRegistry.findFirst({
              where: { direction: params.direction, fiscalYear, departmentId: null },
              select: { id: true },
            });
            candidateId = fallback?.id ?? null;
          }
        }
      }
    }

    if (!candidateId) {
      throw new UnprocessableEntityException({
        code: 'REGISTRY_NOT_FOUND',
        message: `No active document numbering registry found for ${params.direction} (${fiscalYear}).`,
      });
    }

    // Acquire pessimistic row lock on doc_registries row until commit
    const lockedRows = await tx.$queryRaw<LockedRegistryRow[]>`
      SELECT id, code, direction, prefix_pattern, fiscal_year, pad_length, next_seq
      FROM "doc_registries"
      WHERE id = ${candidateId}::uuid AND is_active = true
      FOR UPDATE
    `;
    const locked = lockedRows[0];
    if (!locked) {
      throw new UnprocessableEntityException({
        code: 'REGISTRY_NOT_FOUND',
        message: 'Selected document numbering book is inactive or missing.',
      });
    }

    const assignedSeq = locked.next_seq;
    await tx.$executeRaw`
      UPDATE "doc_registries"
      SET next_seq = next_seq + 1, updated_at = NOW()
      WHERE id = ${locked.id}::uuid
    `;

    const paddedSeq = String(assignedSeq).padStart(locked.pad_length, '0');
    const formatted = locked.prefix_pattern
      .replace(/\{YYYY\}/g, String(locked.fiscal_year))
      .replace(/\{DEPT\}/g, params.departmentCode)
      .replace(/\{SEQ\}/g, paddedSeq);

    const registryNumber = locked.prefix_pattern.includes('{SEQ}')
      ? formatted
      : `${formatted}-${paddedSeq}`;

    return { registryId: locked.id, registryNumber };
  }
}
