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
  Patch,
  Post,
  Put,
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
import { TaskAutomationSchedulerService } from './task-automation.processor';
import { TasksDashboardService } from './tasks-dashboard.service';
import { TasksService } from './tasks.service';

@ApiTags('Task & Project Management (M06)')
@ApiBearerAuth()
@Controller('tasks')
export class TasksController {
  constructor(
    @Inject(TasksService) private readonly tasksService: TasksService,
    @Inject(TasksDashboardService) private readonly dashboardService: TasksDashboardService,
    @Inject(TaskAutomationSchedulerService)
    private readonly scheduler: TaskAutomationSchedulerService,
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
  @RequirePermissions('tasks:item:view')
  @ApiOperation({
    summary: 'Aggregated M06 Task & Project dashboard, Kanban/Calendar/Gantt datasets, and KPIs',
  })
  async dashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.dashboardService.getDashboard(auth, query);
    return { data: payload, meta: this.meta(req, { appliedScope }) };
  }

  @Post('export')
  @RequirePermissions('tasks:item:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export permission-scoped task register as Excel or PDF' })
  async exportTasks(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.dashboardService.exportTasks(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Post('automation/sweep')
  @RequirePermissions('tasks:item:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Trigger overdue task notifications and recurring task spawn sweep immediately',
  })
  async runSweep(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const correlationId = req.correlationId ?? 'unknown';
    const result = await this.tasksService.runAutomationSweep(correlationId, auth.userId);
    let queuedJobId: string | null = null;
    try {
      queuedJobId = await this.scheduler.enqueueSweep(correlationId, auth.userId);
    } catch {
      queuedJobId = null;
    }
    return { data: { ...result, queuedJobId }, meta: this.meta(req) };
  }

  @Get('statuses')
  @RequirePermissions('tasks:item:view')
  @ApiOperation({ summary: 'List configurable task statuses for Kanban & workflows' })
  async listStatuses(@Req() req: RequestWithAuth) {
    const data = await this.tasksService.listStatuses();
    return { data, meta: this.meta(req) };
  }

  @Post('statuses')
  @RequirePermissions('tasks:item:manage')
  @ApiOperation({ summary: 'Create configurable task status' })
  async createStatus(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.createStatus(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Patch('statuses/:id')
  @RequirePermissions('tasks:item:manage')
  @ApiOperation({ summary: 'Update configurable task status' })
  async updateStatus(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.updateStatus(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('projects')
  @RequirePermissions('tasks:item:manage')
  @ApiOperation({ summary: 'Create project with department scope and team member roster' })
  async createProject(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.createProject(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Get('projects/:id')
  @RequirePermissions('tasks:item:view')
  @ApiOperation({ summary: 'Get authorized project detail and progress' })
  async getProject(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.getProjectDetail(auth, id);
    return { data, meta: this.meta(req) };
  }

  @Patch('projects/:id')
  @RequirePermissions('tasks:item:manage')
  @ApiOperation({ summary: 'Update project details or status' })
  async updateProject(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.updateProject(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Put('projects/:id/members')
  @RequirePermissions('tasks:item:manage')
  @ApiOperation({ summary: 'Replace project team members & roles' })
  async upsertProjectMembers(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.upsertProjectMembers(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post()
  @RequirePermissions('tasks:item:create')
  @ApiOperation({
    summary: 'Create task with assignees, priority, deadline, recurrence, and subtasks',
  })
  async createTask(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.createTask(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Get(':id')
  @RequirePermissions('tasks:item:view')
  @ApiOperation({
    summary:
      'Get task detail including subtasks, dependencies, comments, attachments, and activity log',
  })
  async getTask(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.getTaskDetail(auth, id);
    return { data, meta: this.meta(req) };
  }

  @Patch(':id')
  @RequirePermissions('tasks:item:update')
  @ApiOperation({ summary: 'Update task metadata, progress, priority, dates, or recurrence' })
  async updateTask(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.updateTask(auth, id, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Delete(':id')
  @RequirePermissions('tasks:item:delete')
  @ApiOperation({ summary: 'Soft-delete a task' })
  async deleteTask(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    await this.tasksService.deleteTask(auth, id, req.correlationId ?? 'unknown');
    return { data: { deleted: true, id }, meta: this.meta(req) };
  }

  @Patch(':id/status')
  @RequirePermissions('tasks:item:update')
  @ApiOperation({
    summary:
      'Persist Kanban drag-and-drop / status transition and spawn recurring task on completion',
  })
  async moveStatus(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.moveTaskStatus(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Put(':id/assignees')
  @RequirePermissions('tasks:item:assign')
  @ApiOperation({ summary: 'Assign or update multi-user assignees on a task' })
  async assignTask(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.assignTask(auth, id, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post(':id/subtasks')
  @RequirePermissions('tasks:item:update')
  @ApiOperation({ summary: 'Add a checklist subtask item' })
  async addSubtask(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.addSubtask(auth, id, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Patch(':id/subtasks/:subtaskId')
  @RequirePermissions('tasks:item:update')
  @ApiOperation({ summary: 'Toggle subtask completion state and update checklist progress' })
  async toggleSubtask(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('subtaskId', ParseUUIDPipe) subtaskId: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.toggleSubtask(
      auth,
      id,
      subtaskId,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/dependencies')
  @RequirePermissions('tasks:item:update')
  @ApiOperation({ summary: 'Link a predecessor task dependency with cycle prevention' })
  async addDependency(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.addDependency(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Delete(':id/dependencies/:depId')
  @RequirePermissions('tasks:item:update')
  @ApiOperation({ summary: 'Remove a task dependency link' })
  async removeDependency(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('depId', ParseUUIDPipe) depId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.removeDependency(
      auth,
      id,
      depId,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/comments')
  @RequirePermissions('tasks:item:update')
  @ApiOperation({ summary: 'Post a comment to task discussion and activity history' })
  async addComment(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.addComment(auth, id, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post(':id/attachments')
  @RequirePermissions('tasks:item:update')
  @ApiOperation({ summary: 'Attach a private storage file object to a task' })
  async addAttachment(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.addAttachment(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get(':id/attachments/:attachmentId/download')
  @RequirePermissions('tasks:item:view')
  @ApiOperation({
    summary: 'Issue short-lived private presigned download descriptor for task attachment',
  })
  async downloadAttachment(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.tasksService.presignAttachmentDownload(
      auth,
      id,
      attachmentId,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }
}
