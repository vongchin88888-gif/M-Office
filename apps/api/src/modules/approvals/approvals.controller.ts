import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  CurrentUser,
  RequirePermissions,
  type AuthContext,
  type RequestWithAuth,
} from '../../platform/security/auth.decorators';
import { ApprovalEscalationSchedulerService } from './approval-escalation.processor';
import { ApprovalEngineService } from './approval-engine.service';
import { ApprovalsDashboardService } from './approvals-dashboard.service';
import { WorkflowManagementService } from './workflow-management.service';

@ApiTags('Digital Approval Center (M07)')
@ApiBearerAuth()
@Controller('approvals')
export class ApprovalsController {
  constructor(
    @Inject(ApprovalEngineService) private readonly engine: ApprovalEngineService,
    @Inject(ApprovalsDashboardService) private readonly dashboardService: ApprovalsDashboardService,
    @Inject(WorkflowManagementService) private readonly management: WorkflowManagementService,
    @Inject(ApprovalEscalationSchedulerService)
    private readonly scheduler: ApprovalEscalationSchedulerService,
  ) {}

  private meta(req: RequestWithAuth, extra: Record<string, unknown> = {}) {
    return {
      lastUpdatedUtc: new Date().toISOString(),
      timezone: 'Asia/Vientiane' as const,
      correlationId: req.correlationId ?? 'unknown',
      ...extra,
    };
  }

  @Get('dashboard')
  @RequirePermissions('approvals:workflow:view')
  @ApiOperation({ summary: 'Aggregated Digital Approval Center dashboard & queues' })
  async dashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.dashboardService.getDashboard(auth, query);
    return { data: payload, meta: this.meta(req, { appliedScope }) };
  }

  @Post('export')
  @RequirePermissions('approvals:workflow:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export Digital Approval Center ledger as Excel or PDF' })
  async exportApprovals(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.dashboardService.exportApprovals(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Post('instances')
  @RequirePermissions('approvals:workflow:create')
  @ApiOperation({
    summary: 'Submit a new internal approval request into the shared workflow engine',
  })
  async submitInternal(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.engine.submitInternalRequest(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('instances/:id')
  @RequirePermissions('approvals:workflow:view')
  @ApiOperation({
    summary: 'Get workflow instance details, pinned version steps & immutable timeline',
  })
  async getInstance(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.engine.getInstanceDetail(auth, id);
    return { data, meta: this.meta(req) };
  }

  @Post('instances/:id/act')
  @RequirePermissions('approvals:workflow:view')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve, reject, or return an active workflow approval step' })
  async act(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.engine.actOnInstance(auth, id, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('instances/:id/resubmit')
  @RequirePermissions('approvals:workflow:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resubmit a RETURNED workflow instance for review' })
  async resubmit(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.engine.resubmitInstance(auth, id, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('instances/:id/cancel')
  @RequirePermissions('approvals:workflow:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an active or returned workflow instance' })
  async cancel(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.engine.cancelInstance(auth, id, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Get('instances/:id/attachments/:fileId/download')
  @RequirePermissions('approvals:workflow:view')
  @ApiOperation({
    summary: 'Get authorized short-lived private download URL for approval attachment',
  })
  async downloadAttachment(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.engine.downloadInstanceAttachment(auth, id, fileId);
    return { data, meta: this.meta(req) };
  }

  @Get('workflows')
  @RequirePermissions('approvals:workflow:view')
  @ApiOperation({ summary: 'List configurable workflow definitions and published versions' })
  async listWorkflows(@Req() req: RequestWithAuth) {
    const data = await this.management.listDefinitions();
    return { data, meta: this.meta(req) };
  }

  @Post('workflows')
  @RequirePermissions('approvals:workflow:manage')
  @ApiOperation({ summary: 'Create a new configurable versioned workflow definition' })
  async createWorkflow(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.management.createDefinition(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('workflows/:id/versions')
  @RequirePermissions('approvals:workflow:manage')
  @ApiOperation({ summary: 'Publish a new workflow version while preserving active instances' })
  async publishVersion(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.management.publishNewVersion(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('delegations')
  @RequirePermissions('approvals:workflow:view')
  @ApiOperation({ summary: 'List active and historical approval delegations' })
  async listDelegations(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.management.listDelegations(auth);
    return { data, meta: this.meta(req) };
  }

  @Post('delegations')
  @RequirePermissions('approvals:delegation:manage')
  @ApiOperation({ summary: 'Create a time-limited approval delegation' })
  async createDelegation(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.management.createDelegation(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Delete('delegations/:id')
  @RequirePermissions('approvals:delegation:manage')
  @ApiOperation({ summary: 'Revoke an active approval delegation' })
  async revokeDelegation(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.management.revokeDelegation(auth, id, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('escalations/sweep')
  @RequirePermissions('approvals:workflow:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Run SLA reminder and overdue escalation sweep immediately & queue job',
  })
  async runEscalationSweep(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const correlationId = req.correlationId ?? 'unknown';
    const result = await this.engine.runSlaEscalationSweep(correlationId, auth.userId);
    let queuedJobId: string | null = null;
    try {
      queuedJobId = await this.scheduler.enqueueSweep(correlationId, auth.userId);
    } catch {
      queuedJobId = null;
    }
    return { data: { ...result, queuedJobId }, meta: this.meta(req) };
  }
}
