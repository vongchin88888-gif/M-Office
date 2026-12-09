import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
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
import { DocumentsDashboardService } from './documents-dashboard.service';
import { DocumentsService } from './documents.service';

@ApiTags('Document Management System (M05)')
@ApiBearerAuth()
@Controller('documents')
export class DocumentsController {
  constructor(
    @Inject(DocumentsService) private readonly documentsService: DocumentsService,
    @Inject(DocumentsDashboardService)
    private readonly dashboardService: DocumentsDashboardService,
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
  @RequirePermissions('documents:record:view')
  @ApiOperation({
    summary: 'Permission & confidentiality-aware Document Dashboard & metadata search',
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
  @RequirePermissions('documents:record:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Export permission-filtered document register as Excel or PDF' })
  async exportRegister(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.dashboardService.exportDocuments(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Post('categories')
  @RequirePermissions('documents:record:manage')
  @ApiOperation({ summary: 'Create configurable document category' })
  async createCategory(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.createCategory(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('registries')
  @RequirePermissions('documents:record:manage')
  @ApiOperation({ summary: 'Configure document numbering registry pattern & fiscal book' })
  async upsertRegistry(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.upsertRegistry(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('verify-qr')
  @RequirePermissions('documents:record:view')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Access-controlled verification of document QR token' })
  async verifyQr(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.verifyQrToken(
      auth,
      body,
      req.ip,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post()
  @RequirePermissions('documents:record:create')
  @ApiOperation({
    summary:
      'Register incoming/outgoing/memo document with collision-free numbering & malware scan',
  })
  async create(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.createDocument(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get(':id')
  @RequirePermissions('documents:record:view')
  @ApiOperation({ summary: 'Get document metadata, versions, routings, recipients & access logs' })
  async detail(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.getDocumentDetail(
      auth,
      id,
      req.ip,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch(':id')
  @RequirePermissions('documents:record:update')
  @ApiOperation({ summary: 'Update non-archived document metadata' })
  async update(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.updateDocument(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/versions')
  @RequirePermissions('documents:record:update')
  @ApiOperation({ summary: 'Scan and append a new document file version' })
  async addVersion(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.addVersion(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/attachments')
  @RequirePermissions('documents:record:update')
  @ApiOperation({ summary: 'Scan and attach supplemental file to document' })
  async addAttachment(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.addAttachment(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/submit')
  @RequirePermissions('documents:record:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit or resubmit document to Shared Digital Approval Engine (M07)' })
  async submit(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.submitForApproval(
      auth,
      id,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/route')
  @RequirePermissions('documents:record:update')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Route document between departments and staff with recipient tracking' })
  async route(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.routeDocument(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/acknowledge')
  @RequirePermissions('documents:record:view')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark document read and acknowledged by recipient' })
  async acknowledge(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.markReadAndAcknowledge(
      auth,
      id,
      body,
      req.ip,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/dispatch')
  @RequirePermissions('documents:record:approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dispatch an approved document' })
  async dispatch(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.dispatchDocument(
      auth,
      id,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/archive')
  @RequirePermissions('documents:record:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Archive document with retention schedule and physical archive location',
  })
  async archive(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.archiveDocument(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post(':id/qr-token')
  @RequirePermissions('documents:record:view')
  @ApiOperation({ summary: 'Generate time-limited access-controlled QR verification token' })
  async issueQrToken(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.issueQrToken(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get(':id/preview')
  @RequirePermissions('documents:record:view')
  @ApiOperation({ summary: 'Stream authorized PDF preview inline with strict cache-control' })
  async previewPdf(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('versionNo', new ParseIntPipe({ optional: true })) versionNo: number | undefined,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.documentsService.previewPdfBuffer(
      auth,
      id,
      versionNo,
      req.ip,
      req.correlationId ?? 'unknown',
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(file.buffer);
  }

  @Get(':id/download')
  @RequirePermissions('documents:record:view')
  @ApiOperation({
    summary: 'Issue short-lived private presigned download descriptor (ACL & audit logged)',
  })
  async download(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('versionNo', new ParseIntPipe({ optional: true })) versionNo: number | undefined,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.documentsService.presignDownload(
      auth,
      id,
      versionNo,
      req.ip,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }
}
