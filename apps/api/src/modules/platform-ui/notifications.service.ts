import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { SecuritySeverity } from '@moffice/database';
import type { ModuleCode, NotificationDto, NotificationsListDto } from '@moffice/types';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { SseService } from '../../platform/sse/sse.service';

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(SseService) private readonly sseService: SseService,
  ) {}

  private toDto(row: {
    id: string;
    moduleCode: string;
    titleLo: string;
    titleEn: string;
    messageLo: string;
    messageEn: string;
    severity: SecuritySeverity;
    linkRoute: string | null;
    isRead: boolean;
    readAt: Date | null;
    createdAt: Date;
  }): NotificationDto {
    return {
      id: row.id,
      moduleCode: row.moduleCode as ModuleCode,
      titleLo: row.titleLo,
      titleEn: row.titleEn,
      messageLo: row.messageLo,
      messageEn: row.messageEn,
      severity: row.severity,
      linkRoute: row.linkRoute,
      isRead: row.isRead,
      readAt: row.readAt ? row.readAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async createForUser(input: {
    userId: string;
    moduleCode: ModuleCode;
    titleLo: string;
    titleEn: string;
    messageLo: string;
    messageEn: string;
    severity?: SecuritySeverity;
    linkRoute?: string | null;
  }): Promise<NotificationDto> {
    const created = await this.prisma.notification.create({
      data: {
        userId: input.userId,
        moduleCode: input.moduleCode,
        titleLo: input.titleLo,
        titleEn: input.titleEn,
        messageLo: input.messageLo,
        messageEn: input.messageEn,
        severity: input.severity ?? SecuritySeverity.LOW,
        linkRoute: input.linkRoute ?? null,
      },
    });

    this.sseService.emit({
      module: input.moduleCode,
      event: 'notification.created',
      targetUserId: input.userId,
    });

    return this.toDto(created);
  }

  async listForUser(userId: string, limit = 30): Promise<NotificationsListDto> {
    const safeLimit = Math.min(Math.max(limit, 1), 50);
    const [items, unreadCount, total] = await Promise.all([
      this.prisma.notification.findMany({
        where: { userId },
        orderBy: [{ isRead: 'asc' }, { createdAt: 'desc' }],
        take: safeLimit,
      }),
      this.prisma.notification.count({
        where: { userId, isRead: false },
      }),
      this.prisma.notification.count({
        where: { userId },
      }),
    ]);

    return {
      items: items.map((row) => this.toDto(row)),
      unreadCount,
      total,
    };
  }

  async markRead(
    userId: string,
    notificationId: string,
  ): Promise<{ item: NotificationDto; unreadCount: number }> {
    const existing = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!existing) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        messageKey: 'errors.http.notFound',
        message: 'Notification not found.',
      });
    }
    if (existing.userId !== userId) {
      throw new ForbiddenException({
        code: 'RBAC_SCOPE_DENIED',
        messageKey: 'errors.rbac.ownScopeDenied',
        message: 'You may only access your own notifications.',
      });
    }

    const updated = existing.isRead
      ? existing
      : await this.prisma.notification.update({
          where: { id: existing.id },
          data: { isRead: true, readAt: new Date() },
        });

    const unreadCount = await this.prisma.notification.count({
      where: { userId, isRead: false },
    });

    return {
      item: this.toDto(updated),
      unreadCount,
    };
  }

  async markAllRead(userId: string): Promise<{ updatedCount: number; unreadCount: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });

    this.sseService.emit({
      module: 'M11',
      event: 'notification.read_all',
      targetUserId: userId,
    });

    return {
      updatedCount: result.count,
      unreadCount: 0,
    };
  }
}
