import { Controller, Get, Inject, NotFoundException, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { MODULE_REGISTRY } from '@moffice/config';
import type { ApiSuccessEnvelope, FoundationOverview } from '@moffice/types';
import type { RequestWithCorrelation } from '../common/middleware/correlation-id.middleware';
import { Public } from '../platform/security/auth.decorators';
import { PrismaService } from '../platform/prisma/prisma.service';

@ApiTags('Foundation')
@Public()
@Controller('foundation')
export class FoundationController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Get('overview')
  @ApiOperation({
    summary:
      'Real database overview of LHSE organization, 5 departments, RBAC counts & 15-module map',
  })
  async getOverview(
    @Req() req: RequestWithCorrelation,
  ): Promise<ApiSuccessEnvelope<FoundationOverview>> {
    const org = await this.prisma.organization.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });

    if (!org) {
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        messageKey: 'errors.org.notSeeded',
        message: 'Organization has not been seeded yet. Run pnpm db:seed.',
      });
    }

    const [departments, positions, roles, permissions, users, employees] = await Promise.all([
      this.prisma.department.findMany({
        where: { organizationId: org.id, deletedAt: null },
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          code: true,
          nameLo: true,
          nameEn: true,
          sortOrder: true,
          isActive: true,
        },
      }),
      this.prisma.position.count({ where: { organizationId: org.id, deletedAt: null } }),
      this.prisma.role.count({ where: { organizationId: org.id, isActive: true } }),
      this.prisma.permission.count(),
      this.prisma.user.count({ where: { deletedAt: null } }),
      this.prisma.employee.count({ where: { deletedAt: null } }),
    ]);

    return {
      data: {
        organization: {
          code: org.code,
          nameLo: org.nameLo,
          nameEn: org.nameEn,
          defaultLocale: org.defaultLocale,
          timezone: org.timezone,
        },
        counts: {
          departments: departments.length,
          positions,
          roles,
          permissions,
          users,
          employees,
        },
        departments,
        modules: MODULE_REGISTRY.map((m) => ({
          code: m.code,
          route: m.route,
          phase: m.phase,
          foundationReady: true,
        })),
      },
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
      },
    };
  }
}
