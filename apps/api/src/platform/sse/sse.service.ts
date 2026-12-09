import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';
import type { ModuleCode } from '@moffice/types';

export interface SseDomainEvent {
  id: string;
  module: ModuleCode;
  event: string;
  departmentId?: string | null;
  targetUserId?: string | null;
  occurredAtUtc: string;
}

@Injectable()
export class SseService {
  private readonly stream$ = new Subject<SseDomainEvent>();

  emit(payload: Omit<SseDomainEvent, 'id' | 'occurredAtUtc'>): void {
    this.stream$.next({
      ...payload,
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      occurredAtUtc: new Date().toISOString(),
    });
  }

  getEvents$() {
    return this.stream$.asObservable();
  }
}
