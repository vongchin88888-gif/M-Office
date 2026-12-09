import {
  Body,
  Controller,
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
import { MeetingsDashboardService } from './meetings-dashboard.service';
import { MeetingsService } from './meetings.service';

@ApiTags('Meeting and Room Booking (M10)')
@ApiBearerAuth()
@Controller('meetings')
export class MeetingsController {
  constructor(
    @Inject(MeetingsService) private readonly meetingsService: MeetingsService,
    @Inject(MeetingsDashboardService)
    private readonly dashboardService: MeetingsDashboardService,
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
  @RequirePermissions('meetings:room:view')
  @ApiOperation({
    summary: 'Aggregated M10 Meetings & Room Utilization dashboard, calendar, and KPIs',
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
  @RequirePermissions('meetings:report:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export scoped meeting bookings & utilization report (Excel / PDF)' })
  async exportMeetings(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.dashboardService.exportMeetings(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Get('availability')
  @RequirePermissions('meetings:room:view')
  @ApiOperation({ summary: 'Get room availability slots in Asia/Vientiane across date range' })
  async availability(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.getAvailability(auth, query);
    return { data, meta: this.meta(req) };
  }

  @Get('rooms')
  @RequirePermissions('meetings:room:view')
  @ApiOperation({ summary: 'List registered meeting rooms and live occupancy status' })
  async listRooms(@Req() req: RequestWithAuth) {
    const data = await this.meetingsService.listRooms();
    return { data, meta: this.meta(req) };
  }

  @Post('rooms')
  @RequirePermissions('meetings:room:manage')
  @ApiOperation({ summary: 'Register a new conference/meeting room' })
  async createRoom(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.createRoom(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Patch('rooms/:roomId')
  @RequirePermissions('meetings:room:manage')
  @ApiOperation({ summary: 'Update meeting room capacity, equipment, or status' })
  async updateRoom(
    @CurrentUser() auth: AuthContext,
    @Param('roomId', ParseUUIDPipe) roomId: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.updateRoom(
      auth,
      roomId,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('bookings')
  @RequirePermissions('meetings:booking:create')
  @ApiOperation({
    summary: 'Book room (single or recurring series) with transactional conflict prevention',
  })
  async createBooking(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.createBooking(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get(':id')
  @RequirePermissions('meetings:room:view')
  @ApiOperation({ summary: 'Get meeting detail, agenda, attendees, minutes, and action items' })
  async getMeeting(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.getMeetingDetail(auth, id);
    return { data, meta: this.meta(req) };
  }

  @Patch(':id')
  @RequirePermissions('meetings:booking:update')
  @ApiOperation({
    summary: 'Edit or reschedule single occurrence or recurring meeting series',
  })
  async updateBooking(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.updateBooking(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/cancel')
  @RequirePermissions('meetings:room:view')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel room booking or single recurrence occurrence / entire series',
  })
  async cancelBooking(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.cancelBooking(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/rsvp')
  @RequirePermissions('meetings:booking:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit attendee RSVP response (ACCEPTED / TENTATIVE / DECLINED)' })
  async respondRsvp(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.respondRsvp(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/attendance')
  @RequirePermissions('meetings:booking:update')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark actual attendee attendance check-in state' })
  async markAttendance(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.markAttendance(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Put(':id/minutes')
  @RequirePermissions('meetings:booking:update')
  @ApiOperation({ summary: 'Save draft or publish official meeting minutes' })
  async upsertMinutes(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.upsertMinutes(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/attachments')
  @RequirePermissions('meetings:booking:update')
  @ApiOperation({ summary: 'Attach confirmed private storage document to meeting' })
  async addAttachment(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.addAttachment(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get(':id/attachments/:attachmentId/download')
  @RequirePermissions('meetings:room:view')
  @ApiOperation({ summary: 'Issue short-lived private download descriptor for meeting attachment' })
  async downloadAttachment(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.presignAttachmentDownload(auth, id, attachmentId);
    return { data, meta: this.meta(req) };
  }

  @Post(':id/action-items')
  @RequirePermissions('meetings:booking:update')
  @ApiOperation({
    summary: 'Add meeting action item and automatically create linked Task in M06',
  })
  async addActionItem(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.meetingsService.addActionItem(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }
}
