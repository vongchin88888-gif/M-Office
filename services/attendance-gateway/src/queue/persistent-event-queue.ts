import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { GatewayQueueItemDto, IngestAttendanceEventsPayloadDto } from '@moffice/types';

export interface PersistentQueueEntry {
  queueId: string;
  deviceCode: string;
  batchId: string;
  payload: IngestAttendanceEventsPayloadDto;
  attemptCount: number;
  maxAttempts: number;
  status: 'PENDING' | 'DEAD_LETTER';
  nextRetryAtUtc: string;
  lastError: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export function computeExponentialBackoffMs(
  attemptCount: number,
  baseDelayMs = 2_000,
  maxDelayMs = 300_000,
): number {
  const exp = Math.max(0, attemptCount - 1);
  return Math.min(maxDelayMs, baseDelayMs * Math.pow(2, exp));
}

export class PersistentEventQueue {
  private readonly filePath: string;
  private mutex: Promise<void> = Promise.resolve();

  constructor(
    queueDir: string,
    private readonly baseBackoffMs = 2_000,
    private readonly maxAttempts = 8,
  ) {
    this.filePath = path.resolve(queueDir, 'pending-events.json');
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.mutex;
    let release!: () => void;
    this.mutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private async readEntries(): Promise<PersistentQueueEntry[]> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as PersistentQueueEntry[]) : [];
    } catch {
      return [];
    }
  }

  private async writeEntries(entries: PersistentQueueEntry[]): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmp = `${this.filePath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(entries, null, 2), 'utf-8');
    await fs.rename(tmp, this.filePath);
  }

  async enqueue(
    payload: IngestAttendanceEventsPayloadDto,
    nowUtc = new Date(),
  ): Promise<PersistentQueueEntry> {
    return this.withLock(async () => {
      const entries = await this.readEntries();
      const existing = entries.find(
        (e) => e.deviceCode === payload.deviceCode && e.batchId === payload.batchId,
      );
      if (existing) {
        return existing;
      }
      const entry: PersistentQueueEntry = {
        queueId: crypto.randomUUID(),
        deviceCode: payload.deviceCode,
        batchId: payload.batchId,
        payload,
        attemptCount: 0,
        maxAttempts: this.maxAttempts,
        status: 'PENDING',
        nextRetryAtUtc: nowUtc.toISOString(),
        lastError: null,
        createdAtUtc: nowUtc.toISOString(),
        updatedAtUtc: nowUtc.toISOString(),
      };
      entries.push(entry);
      await this.writeEntries(entries);
      return entry;
    });
  }

  async getDueItems(nowUtc = new Date()): Promise<PersistentQueueEntry[]> {
    return this.withLock(async () => {
      const entries = await this.readEntries();
      const nowMs = nowUtc.getTime();
      return entries.filter(
        (e) => e.status === 'PENDING' && new Date(e.nextRetryAtUtc).getTime() <= nowMs,
      );
    });
  }

  async markAckedAndRemove(queueId: string): Promise<void> {
    return this.withLock(async () => {
      const entries = await this.readEntries();
      const remaining = entries.filter((e) => e.queueId !== queueId);
      await this.writeEntries(remaining);
    });
  }

  async markRetryFailed(
    queueId: string,
    errorMessage: string,
    nowUtc = new Date(),
  ): Promise<PersistentQueueEntry | null> {
    return this.withLock(async () => {
      const entries = await this.readEntries();
      const idx = entries.findIndex((e) => e.queueId === queueId);
      if (idx < 0) return null;
      const item = entries[idx]!;
      const nextAttempt = item.attemptCount + 1;
      const isDead = nextAttempt >= item.maxAttempts;
      const delayMs = computeExponentialBackoffMs(nextAttempt, this.baseBackoffMs);
      const updated: PersistentQueueEntry = {
        ...item,
        attemptCount: nextAttempt,
        status: isDead ? 'DEAD_LETTER' : 'PENDING',
        nextRetryAtUtc: new Date(nowUtc.getTime() + delayMs).toISOString(),
        lastError: errorMessage.slice(0, 500),
        updatedAtUtc: nowUtc.toISOString(),
      };
      entries[idx] = updated;
      await this.writeEntries(entries);
      return updated;
    });
  }

  async requeueAll(nowUtc = new Date(), includeDeadLetters = true): Promise<number> {
    return this.withLock(async () => {
      const entries = await this.readEntries();
      let updatedCount = 0;
      const next = entries.map((item) => {
        if (item.status === 'DEAD_LETTER' && !includeDeadLetters) {
          return item;
        }
        updatedCount += 1;
        return {
          ...item,
          status: 'PENDING' as const,
          nextRetryAtUtc: nowUtc.toISOString(),
          updatedAtUtc: nowUtc.toISOString(),
        };
      });
      await this.writeEntries(next);
      return updatedCount;
    });
  }

  async clearForDevice(deviceCode: string): Promise<void> {
    return this.withLock(async () => {
      const entries = await this.readEntries();
      await this.writeEntries(entries.filter((e) => e.deviceCode !== deviceCode));
    });
  }

  async getStats(): Promise<{
    pendingCount: number;
    deadLetterCount: number;
    items: GatewayQueueItemDto[];
  }> {
    return this.withLock(async () => {
      const entries = await this.readEntries();
      let pendingCount = 0;
      let deadLetterCount = 0;
      const items: GatewayQueueItemDto[] = entries.map((e) => {
        if (e.status === 'DEAD_LETTER') deadLetterCount += 1;
        else pendingCount += 1;
        return {
          queueId: e.queueId,
          deviceCode: e.deviceCode,
          batchId: e.batchId,
          attemptCount: e.attemptCount,
          status: e.status,
          nextRetryAtUtc: e.nextRetryAtUtc,
          lastError: e.lastError,
          eventCount: e.payload.events.length,
          createdAtUtc: e.createdAtUtc,
        };
      });
      return { pendingCount, deadLetterCount, items };
    });
  }
}
