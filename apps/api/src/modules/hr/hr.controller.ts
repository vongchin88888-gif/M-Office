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
import { HrImportService } from './hr-import.service';
import { HrKpiService } from './hr-kpi.service';
import { HrOrgService } from './hr-org.service';
import { HrService } from './hr.service';

@ApiTags('Human Resources & Organization (M02)')
@ApiBearerAuth()
@Controller('hr')
export class HrController {
  constructor(
    @Inject(HrService) private readonly hrService: HrService,
    @Inject(HrOrgService) private readonly hrOrgService: HrOrgService,
    @Inject(HrImportService) private readonly hrImportService: HrImportService,
    @Inject(HrKpiService) private readonly hrKpiService: HrKpiService,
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
  @RequirePermissions('hr:employee:view')
  @ApiOperation({ summary: 'Server-side aggregated HR Dashboard & Employee Directory' })
  async dashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.hrService.getDashboard(auth, query);
    return { data: payload, meta: this.meta(req, { appliedScope }) };
  }

  @Post('export')
  @RequirePermissions('hr:employee:export')
  @ApiOperation({ summary: 'Permission-aware Excel/PDF export for scoped employees' })
  async exportEmployees(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.hrService.exportEmployees(auth, body, req.correlationId ?? 'unknown');
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Get('employees')
  @RequirePermissions('hr:employee:view')
  @ApiOperation({
    summary: 'List scoped active employees for selectors & reporting manager pickers',
  })
  async listEmployees(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.hrService.listEmployeesPicker(auth);
    return { data, meta: this.meta(req) };
  }

  @Get('employees/import/template')
  @RequirePermissions('hr:import:manage')
  @ApiOperation({ summary: 'Download official bilingual Excel import template (.xlsx)' })
  async downloadImportTemplate(@Res() res: Response) {
    const file = await this.hrImportService.generateTemplate();
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Post('employees/import/preview')
  @RequirePermissions('hr:import:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate uploaded Excel workbook & detect duplicates before commit' })
  async previewImport(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrImportService.previewImport(auth, body);
    return { data, meta: this.meta(req) };
  }

  @Post('employees/import/commit')
  @RequirePermissions('hr:import:manage')
  @ApiOperation({ summary: 'Atomically commit validated employees into PostgreSQL' })
  async commitImport(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrImportService.commitImport(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('employees')
  @RequirePermissions('hr:employee:create')
  @ApiOperation({ summary: 'Create new employee record with history & optional initial contract' })
  async createEmployee(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.createEmployee(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Get('employees/:id')
  @RequirePermissions('hr:employee:view')
  @ApiOperation({
    summary: 'Get employee detail (PII & confidential files masked unless authorized)',
  })
  async getEmployee(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.getEmployeeById(auth, id);
    return { data, meta: this.meta(req) };
  }

  @Patch('employees/:id')
  @RequirePermissions('hr:employee:update')
  @ApiOperation({ summary: 'Update employee profile and log career history changes' })
  async updateEmployee(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.updateEmployee(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('employees/:id/deactivate')
  @RequirePermissions('hr:employee:delete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate employee and revoke linked user sessions' })
  async deactivateEmployee(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.deactivateEmployee(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('employees/:id/reactivate')
  @RequirePermissions('hr:employee:delete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reactivate a deactivated employee record' })
  async reactivateEmployee(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.reactivateEmployee(auth, id, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('employees/:id/contracts')
  @RequirePermissions('hr:employee:update')
  @ApiOperation({ summary: 'Add employment contract for employee' })
  async addContract(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.addContract(auth, id, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Patch('contracts/:contractId')
  @RequirePermissions('hr:employee:update')
  @ApiOperation({ summary: 'Update employment contract status or dates' })
  async updateContract(
    @CurrentUser() auth: AuthContext,
    @Param('contractId', ParseUUIDPipe) contractId: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.updateContract(
      auth,
      contractId,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('employees/:id/documents')
  @RequirePermissions('hr:employee:update')
  @ApiOperation({ summary: 'Attach private uploaded FileObject to employee documents' })
  async attachDocument(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.attachDocument(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('documents/:docId/download')
  @RequirePermissions('hr:employee:view')
  @ApiOperation({
    summary: 'Presign private download for employee attachment (confidential checked)',
  })
  async downloadDocument(
    @CurrentUser() auth: AuthContext,
    @Param('docId', ParseUUIDPipe) docId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.presignDocumentDownload(
      auth,
      docId,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Delete('documents/:docId')
  @RequirePermissions('hr:employee:update')
  @ApiOperation({ summary: 'Detach employee document reference' })
  async deleteDocument(
    @CurrentUser() auth: AuthContext,
    @Param('docId', ParseUUIDPipe) docId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.deleteDocument(auth, docId, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Post('employees/:id/contacts')
  @RequirePermissions('hr:employee:update')
  @ApiOperation({ summary: 'Add emergency / next-of-kin contact for employee' })
  async addContact(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.addContact(auth, id, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Delete('contacts/:contactId')
  @RequirePermissions('hr:employee:update')
  @ApiOperation({ summary: 'Remove emergency contact record' })
  async deleteContact(
    @CurrentUser() auth: AuthContext,
    @Param('contactId', ParseUUIDPipe) contactId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrService.deleteContact(
      auth,
      contactId,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('departments')
  @RequirePermissions('hr:employee:view')
  @ApiOperation({ summary: 'List departments with head assignments & headcounts' })
  async listDepartments(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.hrOrgService.listDepartments(auth);
    return { data, meta: this.meta(req) };
  }

  @Post('departments')
  @RequirePermissions('hr:department:manage')
  @ApiOperation({ summary: 'Create configurable department or sub-unit' })
  async createDepartment(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrOrgService.createDepartment(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('departments/:id')
  @RequirePermissions('hr:department:manage')
  @ApiOperation({ summary: 'Update department bilingual details, hierarchy parent, or head' })
  async updateDepartment(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrOrgService.updateDepartment(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('job-grades')
  @RequirePermissions('hr:employee:view')
  @ApiOperation({ summary: 'List configurable job grades' })
  async listJobGrades(@Req() req: RequestWithAuth) {
    const data = await this.hrOrgService.listJobGrades();
    return { data, meta: this.meta(req) };
  }

  @Get('positions')
  @RequirePermissions('hr:employee:view')
  @ApiOperation({ summary: 'List positions with department and grade metadata' })
  async listPositions(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.hrOrgService.listPositions(auth);
    return { data, meta: this.meta(req) };
  }

  @Post('positions')
  @RequirePermissions('hr:position:manage')
  @ApiOperation({ summary: 'Create new job position' })
  async createPosition(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrOrgService.createPosition(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Patch('positions/:id')
  @RequirePermissions('hr:position:manage')
  @ApiOperation({ summary: 'Update job position details or active status' })
  async updatePosition(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrOrgService.updatePosition(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('org-chart')
  @RequirePermissions('hr:employee:view')
  @ApiOperation({ summary: 'Build hierarchical department & reporting manager org chart tree' })
  async getOrgChart(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.hrOrgService.getOrgChart(auth);
    return { data, meta: this.meta(req) };
  }

  // ============================================================================
  // Phase B: HR Performance & KPI Evaluation (M02)
  // ============================================================================

  @Get('kpi/dashboard')
  @RequirePermissions('hr:kpi:view')
  @ApiOperation({ summary: 'Aggregated KPI cycles, scores & employee evaluations' })
  async kpiDashboard(
    @CurrentUser() auth: AuthContext,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestWithAuth,
  ) {
    const { payload, appliedScope } = await this.hrKpiService.getDashboard(auth, query);
    return { data: payload, meta: this.meta(req, { appliedScope }) };
  }

  @Post('kpi/export')
  @RequirePermissions('hr:kpi:export')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Permission-scoped KPI performance export (.xlsx / .pdf)' })
  async exportKpis(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
    @Res() res: Response,
  ) {
    const file = await this.hrKpiService.exportKpis(auth, body, req.correlationId ?? 'unknown');
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  }

  @Get('kpi/cycles')
  @RequirePermissions('hr:kpi:view')
  @ApiOperation({ summary: 'List KPI performance review cycles and metric templates' })
  async listKpiCycles(@CurrentUser() auth: AuthContext, @Req() req: RequestWithAuth) {
    const data = await this.hrKpiService.listCycles(auth);
    return { data, meta: this.meta(req) };
  }

  @Post('kpi/cycles')
  @RequirePermissions('hr:kpi:manage')
  @ApiOperation({ summary: 'Create KPI review cycle' })
  async createKpiCycle(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrKpiService.createCycle(auth, body, req.correlationId ?? 'unknown');
    return { data, meta: this.meta(req) };
  }

  @Patch('kpi/cycles/:id')
  @RequirePermissions('hr:kpi:manage')
  @ApiOperation({ summary: 'Update KPI review cycle dates or status' })
  async updateKpiCycle(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrKpiService.updateCycle(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('kpi/templates')
  @RequirePermissions('hr:kpi:manage')
  @ApiOperation({ summary: 'Add weighted KPI metric template to cycle' })
  async addKpiTemplate(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrKpiService.addMetricTemplate(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Patch('kpi/templates/:id')
  @RequirePermissions('hr:kpi:manage')
  @ApiOperation({ summary: 'Update weighted KPI metric template' })
  async updateKpiTemplate(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrKpiService.updateMetricTemplate(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('kpi/evaluations')
  @RequirePermissions('hr:kpi:create')
  @ApiOperation({ summary: 'Create employee KPI evaluation from cycle templates or custom items' })
  async createKpiEvaluation(
    @CurrentUser() auth: AuthContext,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrKpiService.createEvaluation(
      auth,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Get('kpi/evaluations/:id')
  @RequirePermissions('hr:kpi:view')
  @ApiOperation({ summary: 'Get detailed employee KPI evaluation & line items' })
  async getKpiEvaluation(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrKpiService.getEvaluationDetail(auth, id);
    return { data, meta: this.meta(req) };
  }

  @Get('kpi/history/:employeeId')
  @RequirePermissions('hr:kpi:view')
  @ApiOperation({ summary: 'Get historical KPI evaluations for an authorized employee' })
  async getKpiHistory(
    @CurrentUser() auth: AuthContext,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrKpiService.getPerformanceHistory(auth, employeeId);
    return { data, meta: this.meta(req) };
  }

  @Post('kpi/evaluations/:id/self-assessment')
  @RequirePermissions('hr:kpi:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save or submit employee KPI self-assessment' })
  async submitKpiSelfAssessment(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrKpiService.submitSelfAssessment(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }

  @Post('kpi/evaluations/:id/manager-review')
  @RequirePermissions('hr:kpi:manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save manager KPI scores and optionally submit for M07 sign-off' })
  async submitKpiManagerReview(
    @CurrentUser() auth: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: RequestWithAuth,
  ) {
    const data = await this.hrKpiService.submitManagerReview(
      auth,
      id,
      body,
      req.correlationId ?? 'unknown',
    );
    return { data, meta: this.meta(req) };
  }
}
