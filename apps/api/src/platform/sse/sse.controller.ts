import { Controller, Inject, Sse } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { filter, interval, map, merge, Observable } from 'rxjs';
import { AllowAnyAuthenticated, CurrentUser, type AuthContext } from '../security/auth.decorators';
import { SseService } from './sse.service';

interface MessageEventPayload {
  type?: string;
  id?: string;
  data: string | object;
}

@ApiTags('SSE')
@Controller('sse')
export class SseController {
  constructor(@Inject(SseService) private readonly sseService: SseService) {}

  @Sse('events')
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Scope-filtered real-time Server-Sent Events stream' })
  events(@CurrentUser() auth: AuthContext): Observable<MessageEventPayload> {
    const domainEvents$ = this.sseService.getEvents$().pipe(
      filter((evt) => {
        if (evt.targetUserId && evt.targetUserId !== auth.userId) {
          return auth.roleCodes.includes('SUPER_ADMIN') || auth.roleCodes.includes('IT_ADMIN');
        }
        if (evt.departmentId) {
          const hasGlobal = auth.permissions.some((p) => p.dataScope === 'GLOBAL');
          if (hasGlobal) return true;
          return auth.departmentId === evt.departmentId;
        }
        return true;
      }),
      map((evt) => ({
        type: 'module.invalidate',
        id: evt.id,
        data: evt,
      })),
    );

    const heartbeat$ = interval(25_000).pipe(
      map(() => ({
        type: 'heartbeat',
        data: { timestampUtc: new Date().toISOString() },
      })),
    );

    return merge(domainEvents$, heartbeat$);
  }
}
