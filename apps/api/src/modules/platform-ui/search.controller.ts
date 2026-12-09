import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { RequestWithCorrelation } from '../../common/middleware/correlation-id.middleware';
import {
  AllowAnyAuthenticated,
  CurrentUser,
  type AuthContext,
} from '../../platform/security/auth.decorators';
import { SearchService } from './search.service';

@ApiTags('Global Search')
@Controller('search')
export class SearchController {
  constructor(@Inject(SearchService) private readonly searchService: SearchService) {}

  @Get()
  @AllowAnyAuthenticated()
  @ApiOperation({ summary: 'Permission-aware & data-scope-filtered global search' })
  async search(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithCorrelation,
  ) {
    const data = await this.searchService.search(auth, query);
    return {
      data,
      meta: {
        lastUpdatedUtc: new Date().toISOString(),
        timezone: 'Asia/Vientiane',
        correlationId: req.correlationId ?? 'unknown',
        appliedScope: data.appliedScope,
      },
    };
  }
}
