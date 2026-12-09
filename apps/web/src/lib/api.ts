import type {
  ApiProblemDetails,
  ApiSuccessEnvelope,
  AttendanceCorrectionDto,
  BackupJobDto,
  BackupPolicyDto,
  AttendanceDashboardPayload,
  AttendanceImportCommitResultDto,
  AttendanceImportPreviewResponseDto,
  AttendanceRawLogDto,
  AuthenticatedUserProfile,
  BiometricDeviceDto,
  DataScope,
  DeviceCredentialBundleDto,
  DeviceDashboardPayload,
  DevicePrecheckReportDto,
  DeviceUserMappingDto,
  EmployeeContactDto,
  EmployeeContractDto,
  EmployeeDetailDto,
  EmployeeDocumentDto,
  EmployeeRowDto,
  EmployeeShiftDto,
  EmployeeTimesheetPayload,
  FileObjectDto,
  FoundationOverview,
  GlobalSearchResponseDto,
  HolidayDto,
  HrDashboardPayload,
  HrDepartmentDto,
  HrImportCommitResultDto,
  HrImportPreviewResponseDto,
  HrPositionDto,
  JobGradeDto,
  LoginResponse,
  MasterDashboardPayload,
  MasterDashboardVariantDto,
  MasterDatePresetDto,
  MfaSetupResponse,
  ModuleCode,
  NotificationDto,
  NotificationsListDto,
  OrgChartDepartmentNode,
  PermissionDto,
  ReportFormatDto,
  ReportJobRowDto,
  ReportJobStatusDto,
  ReportPreviewPayload,
  ReportScheduleDto,
  ReportScheduleFrequencyDto,
  ReportsDashboardPayload,
  RoleDto,
  SecurityAuditDashboardPayload,
  ServiceReadinessReport,
  ShiftDto,
  StoragePresignResult,
  UserRowDto,
  UserSessionDto,
  UsersDashboardPayload,
  WidgetPreferenceDto,
  WorkScheduleDto,
  ApprovalDashboardPayload,
  DelegationDto,
  WorkflowDefinitionDto,
  WorkflowInstanceDetailDto,
  DocumentCategoryDto,
  DocumentDashboardPayload,
  DocumentDetailDto,
  DocumentQrTokenIssueDto,
  DocumentQrVerifyResultDto,
  DocumentRegistryDto,
  ProjectRowDto,
  TaskDashboardPayload,
  TaskDetailDto,
  TaskStatusConfigDto,
  MeetingDashboardPayload,
  MeetingDetailDto,
  MeetingRoomDto,
  RoomAvailabilitySlotDto,
  EssDashboardPayload,
  EssProfileChangeFieldDto,
  EssProfileChangeRequestDto,
  EssProfilePayload,
  EssProposedContactDto,
  UserPreferenceDto,
  WorkflowInstanceDto,
  AdminOperationsStatusPayload,
  MaintenanceModeStateDto,
  UpdateMaintenanceModeDto,
  DriverDto,
  VehicleAvailabilitySlotDto,
  VehicleBookingRowDto,
  VehicleDashboardPayload,
  VehicleDetailPayload,
  VehicleDto,
  VehicleFuelLogDto,
  VehicleFuelTypeDto,
  VehicleMaintenanceLogDto,
  VehicleMaintenanceStatusDto,
  VehicleMaintenanceTypeDto,
  VehicleStatusDto,
  VehicleTypeDto,
  LeaveAccrualModeDto,
  LeaveBalanceDto,
  LeaveCalendarEntryDto,
  LeaveDashboardPayload,
  LeavePolicyDto,
  LeavePortionDto,
  LeaveRequestDetailDto,
  LeaveTypeDto,
  KpiCycleDto,
  KpiCycleStatusDto,
  KpiDashboardPayload,
  KpiEvaluationDetailDto,
  KpiMetricCategoryDto,
  KpiMetricTemplateDto,
} from '@moffice/types';

export function getApiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4010/api/v1';
}

export function getSwaggerUrl(): string {
  const base = getApiBaseUrl().replace(/\/api\/v1\/?$/, '');
  return `${base}/api/docs`;
}

export function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.split('; ').find((row) => row.startsWith('moffice_csrf='));
  return match ? decodeURIComponent(match.slice('moffice_csrf='.length)) : null;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly messageKey: string;

  constructor(problem: ApiProblemDetails) {
    super(problem.detail || problem.title || `HTTP ${problem.status}`);
    this.status = problem.status;
    this.code = problem.code;
    this.messageKey = problem.messageKey;
  }
}

async function parseErrorResponse(res: Response): Promise<never> {
  let parsed: ApiProblemDetails | null = null;
  try {
    parsed = (await res.json()) as ApiProblemDetails;
  } catch {
    parsed = null;
  }
  if (parsed && typeof parsed.status === 'number') {
    throw new ApiClientError(parsed);
  }
  throw new ApiClientError({
    type: 'about:blank',
    title: 'HTTP Error',
    status: res.status,
    code: 'HTTP_ERROR',
    messageKey: 'errors.http.generic',
    detail: `HTTP ${res.status}`,
    correlationId: 'unknown',
    timestampUtc: new Date().toISOString(),
  });
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true,
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  headers.set('Accept', 'application/json');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const csrf = readCsrfCookie();
    if (csrf) headers.set('X-CSRF-Token', csrf);
  }

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...options,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });

  if (
    res.status === 401 &&
    retryOn401 &&
    !path.startsWith('/auth/login') &&
    !path.startsWith('/auth/refresh')
  ) {
    const refreshRes = await fetch(`${getApiBaseUrl()}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
    });
    if (refreshRes.ok) {
      return apiRequest<T>(path, options, false);
    }
  }

  if (!res.ok) {
    await parseErrorResponse(res);
  }

  return (await res.json()) as T;
}

export async function downloadProtectedExport(
  path: string,
  body: Record<string, unknown>,
  fallbackFileName: string,
): Promise<void> {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  const csrf = readCsrfCookie();
  if (csrf) headers.set('X-CSRF-Token', csrf);

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    credentials: 'include',
  });
  if (!res.ok) {
    await parseErrorResponse(res);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadProtectedGetFile(
  path: string,
  fallbackFileName: string,
): Promise<void> {
  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    method: 'GET',
    credentials: 'include',
  });
  if (!res.ok) {
    await parseErrorResponse(res);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function fetchReadiness(): Promise<ServiceReadinessReport> {
  const res = await fetch(`${getApiBaseUrl()}/health/ready`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<ServiceReadinessReport>;
}

export async function fetchFoundationOverview(): Promise<ApiSuccessEnvelope<FoundationOverview>> {
  const res = await fetch(`${getApiBaseUrl()}/foundation/overview`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<ApiSuccessEnvelope<FoundationOverview>>;
}

export const authApi = {
  login: (payload: { identifier: string; password: string; mfaCode?: string }) =>
    apiRequest<ApiSuccessEnvelope<LoginResponse>>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify(payload) },
      false,
    ),
  verifyMfa: (payload: { challengeToken: string; code: string }) =>
    apiRequest<ApiSuccessEnvelope<LoginResponse>>(
      '/auth/mfa/verify',
      { method: 'POST', body: JSON.stringify(payload) },
      false,
    ),
  logout: () => apiRequest<ApiSuccessEnvelope<{ ok: true }>>('/auth/logout', { method: 'POST' }),
  me: () => apiRequest<ApiSuccessEnvelope<AuthenticatedUserProfile>>('/auth/me'),
  activate: (payload: { token: string; newPassword: string }) =>
    apiRequest<ApiSuccessEnvelope<{ activated: boolean }>>(
      '/auth/activate',
      { method: 'POST', body: JSON.stringify(payload) },
      false,
    ),
  requestReset: (payload: { identifier: string }) =>
    apiRequest<ApiSuccessEnvelope<{ accepted: boolean }>>(
      '/auth/password-reset/request',
      { method: 'POST', body: JSON.stringify(payload) },
      false,
    ),
  confirmReset: (payload: { token: string; newPassword: string }) =>
    apiRequest<ApiSuccessEnvelope<{ reset: boolean }>>(
      '/auth/password-reset/confirm',
      { method: 'POST', body: JSON.stringify(payload) },
      false,
    ),
  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    apiRequest<ApiSuccessEnvelope<{ changed: boolean }>>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setupMfa: () =>
    apiRequest<ApiSuccessEnvelope<MfaSetupResponse>>('/auth/mfa/setup', { method: 'POST' }),
  confirmMfa: (payload: { setupToken: string; code: string }) =>
    apiRequest<ApiSuccessEnvelope<{ enabled: boolean; backupCodes: string[] }>>(
      '/auth/mfa/confirm',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  disableMfa: (payload: { password: string; code: string }) =>
    apiRequest<ApiSuccessEnvelope<{ disabled: boolean }>>('/auth/mfa/disable', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  mySessions: () => apiRequest<ApiSuccessEnvelope<UserSessionDto[]>>('/auth/sessions'),
  revokeMySession: (id: string) =>
    apiRequest<ApiSuccessEnvelope<{ revoked: boolean }>>(`/auth/sessions/${id}`, {
      method: 'DELETE',
    }),
};

export const adminApi = {
  usersDashboard: (params: URLSearchParams) =>
    apiRequest<ApiSuccessEnvelope<UsersDashboardPayload>>(
      `/admin/users/dashboard?${params.toString()}`,
    ),
  createUser: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<UserRowDto>>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  assignRoles: (
    userId: string,
    roleAssignments: Array<{ roleId: string; departmentScopeId?: string | null }>,
  ) =>
    apiRequest<ApiSuccessEnvelope<UserRowDto>>(`/admin/users/${userId}/roles`, {
      method: 'PUT',
      body: JSON.stringify({ roleAssignments }),
    }),
  lockUser: (userId: string, reason: string) =>
    apiRequest<ApiSuccessEnvelope<{ locked: boolean }>>(`/admin/users/${userId}/lock`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  unlockUser: (userId: string) =>
    apiRequest<ApiSuccessEnvelope<{ unlocked: boolean }>>(`/admin/users/${userId}/unlock`, {
      method: 'POST',
    }),
  issueToken: (userId: string, type: 'activation-token' | 'reset-token') =>
    apiRequest<ApiSuccessEnvelope<{ token: string; tokenType: string; expiresAtUtc: string }>>(
      `/admin/users/${userId}/${type}`,
      { method: 'POST' },
    ),
  roles: () => apiRequest<ApiSuccessEnvelope<RoleDto[]>>('/admin/roles'),
  createRole: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<RoleDto>>('/admin/roles', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateRole: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<RoleDto>>(`/admin/roles/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  permissions: () => apiRequest<ApiSuccessEnvelope<PermissionDto[]>>('/admin/permissions'),
  updateRolePermissions: (
    roleId: string,
    grants: Array<{ permissionId: string; dataScope: string }>,
  ) =>
    apiRequest<ApiSuccessEnvelope<RoleDto>>(`/admin/roles/${roleId}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ grants }),
    }),
};

export const securityApi = {
  sessions: (params: URLSearchParams) =>
    apiRequest<
      ApiSuccessEnvelope<{
        items: UserSessionDto[];
        total: number;
        page: number;
        pageSize: number;
      }>
    >(`/security/sessions?${params.toString()}`),
  revokeSession: (id: string) =>
    apiRequest<ApiSuccessEnvelope<{ revoked: boolean }>>(`/security/sessions/${id}`, {
      method: 'DELETE',
    }),
  revokeUserSessions: (userId: string) =>
    apiRequest<ApiSuccessEnvelope<{ revokedCount: number }>>(
      `/security/sessions/revoke-user/${userId}`,
      { method: 'POST' },
    ),
  auditDashboard: (params: URLSearchParams) =>
    apiRequest<ApiSuccessEnvelope<SecurityAuditDashboardPayload>>(
      `/security/audit/dashboard?${params.toString()}`,
    ),
  runBackup: (triggerType: 'MANUAL' | 'RESTORE_DRILL' = 'MANUAL') =>
    apiRequest<ApiSuccessEnvelope<BackupJobDto>>('/security/backups/run', {
      method: 'POST',
      body: JSON.stringify({ triggerType }),
    }),
  runRestoreDrill: () =>
    apiRequest<ApiSuccessEnvelope<BackupJobDto>>('/security/backups/restore-drill', {
      method: 'POST',
    }),
  updateBackupPolicy: (body: {
    cronExpression?: string;
    retentionDays?: number;
    isEnabled?: boolean;
  }) =>
    apiRequest<ApiSuccessEnvelope<BackupPolicyDto>>('/security/backups/policy', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
};

export function resolveStorageUrl(url: string): string {
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  const root = getApiBaseUrl().replace(/\/api\/v1\/?$/, '');
  return `${root}${url.startsWith('/') ? url : `/${url}`}`;
}

export const platformUiApi = {
  search: (q: string, limit = 12) => {
    const params = new URLSearchParams({ q, limit: String(limit) });
    return apiRequest<ApiSuccessEnvelope<GlobalSearchResponseDto>>(`/search?${params.toString()}`);
  },
  notifications: (limit = 30) =>
    apiRequest<ApiSuccessEnvelope<NotificationsListDto>>(`/notifications?limit=${limit}`),
  markNotificationRead: (id: string) =>
    apiRequest<ApiSuccessEnvelope<{ item: NotificationDto; unreadCount: number }>>(
      `/notifications/${id}/read`,
      { method: 'PATCH' },
    ),
  markAllNotificationsRead: () =>
    apiRequest<ApiSuccessEnvelope<{ updatedCount: number; unreadCount: number }>>(
      '/notifications/read-all',
      { method: 'POST' },
    ),
  getWidgetPreferences: (moduleCode: ModuleCode) =>
    apiRequest<ApiSuccessEnvelope<WidgetPreferenceDto>>(`/preferences/widgets/${moduleCode}`),
  saveWidgetPreferences: (
    moduleCode: ModuleCode,
    payload: { hiddenWidgetIds: string[]; widgetOrder: string[]; compactDensity: boolean },
  ) =>
    apiRequest<ApiSuccessEnvelope<WidgetPreferenceDto>>(`/preferences/widgets/${moduleCode}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
};

export const storageApi = {
  presignUpload: (payload: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    moduleCode: ModuleCode;
  }) =>
    apiRequest<ApiSuccessEnvelope<StoragePresignResult & { fileObjectId: string }>>(
      '/storage/presign-upload',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  uploadToPresignedUrl: async (url: string, file: File): Promise<{ sha256?: string }> => {
    const resolved = resolveStorageUrl(url);
    const res = await fetch(resolved, {
      method: 'PUT',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    });
    if (!res.ok) {
      throw new Error(`Upload failed with HTTP ${res.status}`);
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const json = (await res.json()) as { sha256?: string };
      return { sha256: json.sha256 };
    }
    return {};
  },
  confirmUpload: (fileObjectId: string, sha256?: string) =>
    apiRequest<ApiSuccessEnvelope<FileObjectDto>>(`/storage/${fileObjectId}/confirm`, {
      method: 'POST',
      body: JSON.stringify(sha256 ? { sha256 } : {}),
    }),
  presignDownload: (fileObjectId: string) =>
    apiRequest<ApiSuccessEnvelope<StoragePresignResult & { fileObject: FileObjectDto }>>(
      `/storage/${fileObjectId}/download`,
    ),
};

export const hrApi = {
  dashboard: (params: URLSearchParams) =>
    apiRequest<ApiSuccessEnvelope<HrDashboardPayload>>(`/hr/dashboard?${params.toString()}`),
  employeesPicker: () => apiRequest<ApiSuccessEnvelope<EmployeeRowDto[]>>('/hr/employees'),
  getEmployee: (id: string) =>
    apiRequest<ApiSuccessEnvelope<EmployeeDetailDto>>(`/hr/employees/${id}`),
  createEmployee: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<EmployeeDetailDto>>('/hr/employees', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateEmployee: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<EmployeeDetailDto>>(`/hr/employees/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deactivateEmployee: (id: string, reason: string) =>
    apiRequest<ApiSuccessEnvelope<EmployeeDetailDto>>(`/hr/employees/${id}/deactivate`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  reactivateEmployee: (id: string) =>
    apiRequest<ApiSuccessEnvelope<EmployeeDetailDto>>(`/hr/employees/${id}/reactivate`, {
      method: 'POST',
    }),
  addContract: (employeeId: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<EmployeeContractDto>>(`/hr/employees/${employeeId}/contracts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateContract: (contractId: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<EmployeeContractDto>>(`/hr/contracts/${contractId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  attachDocument: (employeeId: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<EmployeeDocumentDto>>(`/hr/employees/${employeeId}/documents`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  downloadDocument: (docId: string) =>
    apiRequest<ApiSuccessEnvelope<StoragePresignResult & { originalName: string }>>(
      `/hr/documents/${docId}/download`,
    ),
  deleteDocument: (docId: string) =>
    apiRequest<ApiSuccessEnvelope<{ deleted: boolean }>>(`/hr/documents/${docId}`, {
      method: 'DELETE',
    }),
  addContact: (employeeId: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<EmployeeContactDto>>(`/hr/employees/${employeeId}/contacts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteContact: (contactId: string) =>
    apiRequest<ApiSuccessEnvelope<{ deleted: boolean }>>(`/hr/contacts/${contactId}`, {
      method: 'DELETE',
    }),
  departments: () => apiRequest<ApiSuccessEnvelope<HrDepartmentDto[]>>('/hr/departments'),
  createDepartment: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<HrDepartmentDto>>('/hr/departments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDepartment: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<HrDepartmentDto>>(`/hr/departments/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  jobGrades: () => apiRequest<ApiSuccessEnvelope<JobGradeDto[]>>('/hr/job-grades'),
  positions: () => apiRequest<ApiSuccessEnvelope<HrPositionDto[]>>('/hr/positions'),
  createPosition: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<HrPositionDto>>('/hr/positions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePosition: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<HrPositionDto>>(`/hr/positions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  orgChart: () => apiRequest<ApiSuccessEnvelope<OrgChartDepartmentNode[]>>('/hr/org-chart'),
  downloadImportTemplate: async () => {
    const res = await fetch(`${getApiBaseUrl()}/hr/employees/import/template`, {
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      await parseErrorResponse(res);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'moffice-hr-import-template.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  previewImport: (fileObjectId: string) =>
    apiRequest<ApiSuccessEnvelope<HrImportPreviewResponseDto>>('/hr/employees/import/preview', {
      method: 'POST',
      body: JSON.stringify({ fileObjectId }),
    }),
  commitImport: (rows: unknown[]) =>
    apiRequest<ApiSuccessEnvelope<HrImportCommitResultDto>>('/hr/employees/import/commit', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),
};

export const attendanceApi = {
  dashboard: (params: URLSearchParams) =>
    apiRequest<ApiSuccessEnvelope<AttendanceDashboardPayload>>(
      `/attendance/dashboard?${params.toString()}`,
    ),
  recordPunch: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<{ rawLog: AttendanceRawLogDto; deduplicated: boolean }>>(
      '/attendance/punches',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  processDaily: (payload: Record<string, unknown>) =>
    apiRequest<
      ApiSuccessEnvelope<{
        from: string;
        to: string;
        employeesCount: number;
        processedCount: number;
      }>
    >('/attendance/process', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  timesheet: (params: URLSearchParams) =>
    apiRequest<ApiSuccessEnvelope<EmployeeTimesheetPayload>>(
      `/attendance/timesheets?${params.toString()}`,
    ),
  schedules: () => apiRequest<ApiSuccessEnvelope<WorkScheduleDto[]>>('/attendance/schedules'),
  createSchedule: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<WorkScheduleDto>>('/attendance/schedules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSchedule: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<WorkScheduleDto>>(`/attendance/schedules/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  shifts: () => apiRequest<ApiSuccessEnvelope<ShiftDto[]>>('/attendance/shifts'),
  createShift: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<ShiftDto>>('/attendance/shifts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateShift: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<ShiftDto>>(`/attendance/shifts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  employeeShifts: (employeeId?: string) =>
    apiRequest<ApiSuccessEnvelope<EmployeeShiftDto[]>>(
      employeeId
        ? `/attendance/employee-shifts?employeeId=${employeeId}`
        : '/attendance/employee-shifts',
    ),
  assignEmployeeShift: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<EmployeeShiftDto>>('/attendance/employee-shifts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  bulkAssignDepartment: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<{ assignedCount: number }>>(
      '/attendance/employee-shifts/bulk-department',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  holidays: (year?: number) =>
    apiRequest<ApiSuccessEnvelope<HolidayDto[]>>(
      year ? `/attendance/holidays?year=${year}` : '/attendance/holidays',
    ),
  createHoliday: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<HolidayDto>>('/attendance/holidays', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateHoliday: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<HolidayDto>>(`/attendance/holidays/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  corrections: (params?: URLSearchParams) =>
    apiRequest<ApiSuccessEnvelope<AttendanceCorrectionDto[]>>(
      params && params.toString()
        ? `/attendance/corrections?${params.toString()}`
        : '/attendance/corrections',
    ),
  createCorrection: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<AttendanceCorrectionDto>>('/attendance/corrections', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  approveCorrection: (id: string, reviewNote?: string) =>
    apiRequest<ApiSuccessEnvelope<AttendanceCorrectionDto>>(
      `/attendance/corrections/${id}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ ...(reviewNote ? { reviewNote } : {}) }),
      },
    ),
  rejectCorrection: (id: string, reviewNote?: string) =>
    apiRequest<ApiSuccessEnvelope<AttendanceCorrectionDto>>(
      `/attendance/corrections/${id}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ ...(reviewNote ? { reviewNote } : {}) }),
      },
    ),
  cancelCorrection: (id: string) =>
    apiRequest<ApiSuccessEnvelope<AttendanceCorrectionDto>>(
      `/attendance/corrections/${id}/cancel`,
      {
        method: 'POST',
      },
    ),
  downloadImportTemplate: async (format: 'xlsx' | 'csv') => {
    const res = await fetch(`${getApiBaseUrl()}/attendance/import/template?format=${format}`, {
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      await parseErrorResponse(res);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      format === 'csv'
        ? 'moffice-attendance-import-template.csv'
        : 'moffice-attendance-import-template.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  previewImport: (fileObjectId: string) =>
    apiRequest<ApiSuccessEnvelope<AttendanceImportPreviewResponseDto>>(
      '/attendance/import/preview',
      {
        method: 'POST',
        body: JSON.stringify({ fileObjectId }),
      },
    ),
  commitImport: (rows: unknown[]) =>
    apiRequest<ApiSuccessEnvelope<AttendanceImportCommitResultDto>>('/attendance/import/commit', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),
};

export const attendanceDevicesApi = {
  dashboard: (params: URLSearchParams) =>
    apiRequest<ApiSuccessEnvelope<DeviceDashboardPayload>>(
      `/attendance/devices/dashboard?${params.toString()}`,
    ),
  createDevice: (payload: Record<string, unknown>) =>
    apiRequest<
      ApiSuccessEnvelope<{
        device: BiometricDeviceDto;
        credentials: DeviceCredentialBundleDto;
      }>
    >('/attendance/devices', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDevice: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<BiometricDeviceDto>>(`/attendance/devices/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  rotateCredentials: (id: string) =>
    apiRequest<ApiSuccessEnvelope<DeviceCredentialBundleDto>>(
      `/attendance/devices/${id}/rotate-credentials`,
      { method: 'POST' },
    ),
  runPrecheck: (id: string) =>
    apiRequest<ApiSuccessEnvelope<DevicePrecheckReportDto>>(`/attendance/devices/${id}/precheck`, {
      method: 'POST',
    }),
  authorizePhysical: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<BiometricDeviceDto>>(
      `/attendance/devices/${id}/authorize-physical`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  triggerSync: (id: string, payload: Record<string, unknown> = {}) =>
    apiRequest<
      ApiSuccessEnvelope<{
        queued: boolean;
        queueId: string;
        blocked: boolean;
        blockedReason: string | null;
        ingestResult: unknown;
      }>
    >(`/attendance/devices/${id}/sync`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  usbImport: (id: string, payload: Record<string, unknown>) =>
    apiRequest<
      ApiSuccessEnvelope<{
        parsedCount: number;
        queued: boolean;
        queueId: string;
        error: string | null;
        ingestResult: {
          insertedCount: number;
          duplicateCount: number;
          quarantinedCount: number;
          failedCount: number;
        } | null;
      }>
    >(`/attendance/devices/${id}/usb-import`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  flushQueue: () =>
    apiRequest<ApiSuccessEnvelope<Record<string, unknown>>>('/attendance/devices/queue/flush', {
      method: 'POST',
    }),
  upsertMapping: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<DeviceUserMappingDto>>('/attendance/devices/mappings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteMapping: (mappingId: string) =>
    apiRequest<ApiSuccessEnvelope<{ deleted: boolean }>>(
      `/attendance/devices/mappings/${mappingId}`,
      { method: 'DELETE' },
    ),
  resolveQuarantine: (quarantineId: string, payload: Record<string, unknown>) =>
    apiRequest<
      ApiSuccessEnvelope<{
        resolvedCount: number;
        promotedRawCount: number;
        processedDailyCount: number;
      }>
    >(`/attendance/devices/quarantine/${quarantineId}/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  ignoreQuarantine: (quarantineId: string) =>
    apiRequest<ApiSuccessEnvelope<{ ignored: boolean }>>(
      `/attendance/devices/quarantine/${quarantineId}/ignore`,
      { method: 'POST' },
    ),
  retryFailed: (failedId: string) =>
    apiRequest<ApiSuccessEnvelope<Record<string, unknown>>>(
      `/attendance/devices/failed/${failedId}/retry`,
      { method: 'POST' },
    ),
  dismissFailed: (failedId: string) =>
    apiRequest<ApiSuccessEnvelope<{ dismissed: boolean }>>(
      `/attendance/devices/failed/${failedId}/dismiss`,
      { method: 'POST' },
    ),
};

export const approvalsApi = {
  dashboard: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<ApiSuccessEnvelope<ApprovalDashboardPayload>>(
      `/approvals/dashboard${suffix}`,
    );
  },
  getInstance: (id: string) =>
    apiRequest<ApiSuccessEnvelope<WorkflowInstanceDetailDto>>(`/approvals/instances/${id}`),
  submitInternal: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<WorkflowInstanceDetailDto>>('/approvals/instances', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  act: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<WorkflowInstanceDetailDto>>(`/approvals/instances/${id}/act`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resubmit: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<WorkflowInstanceDetailDto>>(
      `/approvals/instances/${id}/resubmit`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  cancel: (id: string, comment?: string) =>
    apiRequest<ApiSuccessEnvelope<WorkflowInstanceDetailDto>>(`/approvals/instances/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ comment: comment ?? null }),
    }),
  downloadAttachment: (instanceId: string, fileId: string) =>
    apiRequest<ApiSuccessEnvelope<{ fileObject: FileObjectDto; url: string }>>(
      `/approvals/instances/${instanceId}/attachments/${fileId}/download`,
    ),
  listWorkflows: () =>
    apiRequest<ApiSuccessEnvelope<WorkflowDefinitionDto[]>>('/approvals/workflows'),
  createWorkflow: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<WorkflowDefinitionDto>>('/approvals/workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  publishVersion: (definitionId: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<WorkflowDefinitionDto>>(
      `/approvals/workflows/${definitionId}/versions`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  createDelegation: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<DelegationDto>>('/approvals/delegations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  revokeDelegation: (delegationId: string) =>
    apiRequest<ApiSuccessEnvelope<DelegationDto>>(`/approvals/delegations/${delegationId}`, {
      method: 'DELETE',
    }),
  runSlaSweep: () =>
    apiRequest<
      ApiSuccessEnvelope<{
        remindedCount: number;
        escalatedCount: number;
        queuedJobId: string | null;
      }>
    >('/approvals/escalations/sweep', { method: 'POST' }),
  exportReport: async (payload: Record<string, unknown>) => {
    const res = await fetch(`${getApiBaseUrl()}/approvals/export`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'content-type': 'application/json',
        ...(readCsrfCookie() ? { 'x-csrf-token': readCsrfCookie()! } : {}),
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) await parseErrorResponse(res);
    return res.blob();
  },
};

export const documentsApi = {
  dashboard: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<ApiSuccessEnvelope<DocumentDashboardPayload>>(
      `/documents/dashboard${suffix}`,
    );
  },
  getDetail: (id: string) => apiRequest<ApiSuccessEnvelope<DocumentDetailDto>>(`/documents/${id}`),
  create: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<DocumentDetailDto>>('/documents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  update: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<DocumentDetailDto>>(`/documents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  addVersion: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<DocumentDetailDto>>(`/documents/${id}/versions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  addAttachment: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<DocumentDetailDto>>(`/documents/${id}/attachments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submit: (id: string) =>
    apiRequest<ApiSuccessEnvelope<DocumentDetailDto>>(`/documents/${id}/submit`, {
      method: 'POST',
    }),
  route: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<DocumentDetailDto>>(`/documents/${id}/route`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  acknowledge: (id: string, note?: string) =>
    apiRequest<ApiSuccessEnvelope<DocumentDetailDto>>(`/documents/${id}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ note: note ?? null }),
    }),
  dispatch: (id: string) =>
    apiRequest<ApiSuccessEnvelope<DocumentDetailDto>>(`/documents/${id}/dispatch`, {
      method: 'POST',
    }),
  archive: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<DocumentDetailDto>>(`/documents/${id}/archive`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  issueQrToken: (id: string, ttlHours = 72) =>
    apiRequest<ApiSuccessEnvelope<DocumentQrTokenIssueDto>>(`/documents/${id}/qr-token`, {
      method: 'POST',
      body: JSON.stringify({ ttlHours }),
    }),
  verifyQrToken: (token: string) =>
    apiRequest<ApiSuccessEnvelope<DocumentQrVerifyResultDto>>('/documents/verify-qr', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  downloadSigned: (id: string, versionNo?: number) => {
    const suffix = versionNo ? `?versionNo=${versionNo}` : '';
    return apiRequest<
      ApiSuccessEnvelope<{
        fileName: string;
        mimeType: string;
        url: string;
        confidentiality: string;
      }>
    >(`/documents/${id}/download${suffix}`);
  },
  fetchPreviewBlob: async (id: string, versionNo?: number) => {
    const suffix = versionNo ? `?versionNo=${versionNo}` : '';
    const res = await fetch(`${getApiBaseUrl()}/documents/${id}/preview${suffix}`, {
      credentials: 'include',
    });
    if (!res.ok) await parseErrorResponse(res);
    return res.blob();
  },
  createCategory: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<DocumentCategoryDto>>('/documents/categories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  upsertRegistry: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<DocumentRegistryDto>>('/documents/registries', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export const tasksApi = {
  dashboard: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<ApiSuccessEnvelope<TaskDashboardPayload>>(`/tasks/dashboard${suffix}`);
  },
  getDetail: (id: string) => apiRequest<ApiSuccessEnvelope<TaskDetailDto>>(`/tasks/${id}`),
  create: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<TaskDetailDto>>('/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  update: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<TaskDetailDto>>(`/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteTask: (id: string) =>
    apiRequest<ApiSuccessEnvelope<{ deleted: boolean; id: string }>>(`/tasks/${id}`, {
      method: 'DELETE',
    }),
  moveStatus: (
    id: string,
    payload: { statusId: string; sortOrder?: number; progressPct?: number },
  ) =>
    apiRequest<ApiSuccessEnvelope<TaskDetailDto>>(`/tasks/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  assign: (id: string, assignees: Array<{ employeeId: string; isLead?: boolean }>) =>
    apiRequest<ApiSuccessEnvelope<TaskDetailDto>>(`/tasks/${id}/assignees`, {
      method: 'PUT',
      body: JSON.stringify({ assignees }),
    }),
  addSubtask: (
    id: string,
    payload: { titleLo: string; titleEn: string; assigneeEmployeeId?: string | null },
  ) =>
    apiRequest<ApiSuccessEnvelope<TaskDetailDto>>(`/tasks/${id}/subtasks`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  toggleSubtask: (id: string, subtaskId: string, isCompleted: boolean) =>
    apiRequest<ApiSuccessEnvelope<TaskDetailDto>>(`/tasks/${id}/subtasks/${subtaskId}`, {
      method: 'PATCH',
      body: JSON.stringify({ isCompleted }),
    }),
  addDependency: (id: string, payload: { dependsOnTaskId: string; dependencyType: string }) =>
    apiRequest<ApiSuccessEnvelope<TaskDetailDto>>(`/tasks/${id}/dependencies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  removeDependency: (id: string, depId: string) =>
    apiRequest<ApiSuccessEnvelope<TaskDetailDto>>(`/tasks/${id}/dependencies/${depId}`, {
      method: 'DELETE',
    }),
  addComment: (id: string, body: string) =>
    apiRequest<ApiSuccessEnvelope<TaskDetailDto>>(`/tasks/${id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    }),
  addAttachment: (id: string, payload: { fileObjectId: string; label: string }) =>
    apiRequest<ApiSuccessEnvelope<TaskDetailDto>>(`/tasks/${id}/attachments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  downloadAttachment: (id: string, attachmentId: string) =>
    apiRequest<
      ApiSuccessEnvelope<{
        attachmentId: string;
        fileObjectId: string;
        originalName: string;
        mimeType: string;
        sizeBytes: number;
        url: string;
        expiresAtUtc: string;
      }>
    >(`/tasks/${id}/attachments/${attachmentId}/download`),
  createProject: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<ProjectRowDto>>('/tasks/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProject: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<ProjectRowDto>>(`/tasks/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  upsertProjectMembers: (
    id: string,
    members: Array<{ employeeId: string; role: 'LEAD' | 'MEMBER' | 'VIEWER' }>,
  ) =>
    apiRequest<ApiSuccessEnvelope<ProjectRowDto>>(`/tasks/projects/${id}/members`, {
      method: 'PUT',
      body: JSON.stringify({ members }),
    }),
  createStatus: (payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<TaskStatusConfigDto>>('/tasks/statuses', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateStatus: (id: string, payload: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<TaskStatusConfigDto>>(`/tasks/statuses/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  runSweep: () =>
    apiRequest<
      ApiSuccessEnvelope<{
        overdueNotifiedCount: number;
        recurringSpawnedCount: number;
        queuedJobId: string | null;
      }>
    >('/tasks/automation/sweep', { method: 'POST' }),
};

export const meetingsApi = {
  dashboard: (params: {
    from?: string;
    to?: string;
    departmentId?: string;
    roomId?: string;
    status?: string;
    scopeView?: 'ALL' | 'MY' | 'DEPARTMENT';
    q?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString();
    return apiRequest<
      ApiSuccessEnvelope<MeetingDashboardPayload> & {
        meta: {
          appliedScope: DataScope;
          lastUpdatedUtc: string;
          timezone: 'Asia/Vientiane';
          correlationId: string;
        };
      }
    >(`/meetings/dashboard${suffix ? `?${suffix}` : ''}`);
  },
  availability: (params: {
    roomId?: string;
    from?: string;
    to?: string;
    minCapacity?: number;
    equipment?: string;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString();
    return apiRequest<
      ApiSuccessEnvelope<{
        fromDateLocal: string;
        toDateLocal: string;
        rooms: MeetingRoomDto[];
        slots: RoomAvailabilitySlotDto[];
      }>
    >(`/meetings/availability${suffix ? `?${suffix}` : ''}`);
  },
  rooms: () => apiRequest<ApiSuccessEnvelope<MeetingRoomDto[]>>('/meetings/rooms'),
  createRoom: (body: {
    roomCode?: string;
    nameLo: string;
    nameEn: string;
    locationLo: string;
    locationEn: string;
    floor?: string | null;
    capacity: number;
    equipment?: string[];
    descriptionLo?: string | null;
    descriptionEn?: string | null;
    requiresApproval?: boolean;
    isActive?: boolean;
  }) =>
    apiRequest<ApiSuccessEnvelope<MeetingRoomDto>>('/meetings/rooms', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateRoom: (
    roomId: string,
    body: {
      nameLo?: string;
      nameEn?: string;
      locationLo?: string;
      locationEn?: string;
      floor?: string | null;
      capacity?: number;
      equipment?: string[];
      descriptionLo?: string | null;
      descriptionEn?: string | null;
      requiresApproval?: boolean;
      isActive?: boolean;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<MeetingRoomDto>>(`/meetings/rooms/${roomId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  createBooking: (body: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<MeetingDetailDto & { createdCount: number }>>(
      '/meetings/bookings',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  getDetail: (id: string) => apiRequest<ApiSuccessEnvelope<MeetingDetailDto>>(`/meetings/${id}`),
  updateBooking: (id: string, body: Record<string, unknown>) =>
    apiRequest<ApiSuccessEnvelope<MeetingDetailDto>>(`/meetings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  cancelBooking: (
    id: string,
    body: { scope: 'THIS_ONLY' | 'THIS_AND_FOLLOWING' | 'ALL'; reason: string },
  ) =>
    apiRequest<ApiSuccessEnvelope<MeetingDetailDto>>(`/meetings/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  respondRsvp: (
    id: string,
    body: { rsvpStatus: 'ACCEPTED' | 'DECLINED' | 'TENTATIVE'; rsvpNote?: string | null },
  ) =>
    apiRequest<ApiSuccessEnvelope<MeetingDetailDto>>(`/meetings/${id}/rsvp`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  markAttendance: (
    id: string,
    body: { attendances: Array<{ employeeId: string; attended: boolean }> },
  ) =>
    apiRequest<ApiSuccessEnvelope<MeetingDetailDto>>(`/meetings/${id}/attendance`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  upsertMinutes: (
    id: string,
    body: {
      summaryLo?: string | null;
      summaryEn?: string | null;
      decisions: string[];
      publish: boolean;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<MeetingDetailDto>>(`/meetings/${id}/minutes`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  addAttachment: (id: string, body: { fileObjectId: string; label: string }) =>
    apiRequest<ApiSuccessEnvelope<MeetingDetailDto>>(`/meetings/${id}/attachments`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  downloadAttachment: (id: string, attachmentId: string) =>
    apiRequest<
      ApiSuccessEnvelope<{
        attachmentId: string;
        fileObjectId: string;
        originalName: string;
        mimeType: string;
        sizeBytes: number;
        url: string;
        expiresAtUtc: string;
      }>
    >(`/meetings/${id}/attachments/${attachmentId}/download`),
  addActionItem: (
    id: string,
    body: {
      titleLo: string;
      titleEn: string;
      descriptionLo?: string | null;
      descriptionEn?: string | null;
      assigneeEmployeeId?: string | null;
      dueDate?: string | null;
      priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
      createLinkedTask: boolean;
      projectId?: string | null;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<MeetingDetailDto>>(`/meetings/${id}/action-items`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export const essApi = {
  dashboard: (params: {
    from?: string;
    to?: string;
    sourceModule?: ModuleCode | '';
    q?: string;
    sortBy?: 'dateLocal' | 'sourceModule' | 'referenceCode' | 'status';
    sortDir?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString();
    return apiRequest<ApiSuccessEnvelope<EssDashboardPayload>>(
      `/ess/dashboard${suffix ? `?${suffix}` : ''}`,
    );
  },
  profile: () => apiRequest<ApiSuccessEnvelope<EssProfilePayload>>('/ess/profile'),
  listProfileRequests: (scopeView: 'OWN' | 'REVIEW' = 'OWN') =>
    apiRequest<ApiSuccessEnvelope<EssProfileChangeRequestDto[]>>(
      `/ess/profile-requests?scopeView=${scopeView}`,
    ),
  createProfileRequest: (body: {
    fieldType: EssProfileChangeFieldDto;
    proposedValueLo?: string | null;
    proposedValueEn?: string | null;
    proposedContact?: EssProposedContactDto | null;
    reason: string;
    attachmentFileId?: string | null;
  }) =>
    apiRequest<ApiSuccessEnvelope<EssProfileChangeRequestDto>>('/ess/profile-requests', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  cancelProfileRequest: (id: string) =>
    apiRequest<ApiSuccessEnvelope<EssProfileChangeRequestDto>>(
      `/ess/profile-requests/${id}/cancel`,
      {
        method: 'POST',
      },
    ),
  reviewProfileRequest: (
    id: string,
    body: { decision: 'APPROVED' | 'REJECTED' | 'RETURNED'; reviewNote: string },
  ) =>
    apiRequest<ApiSuccessEnvelope<EssProfileChangeRequestDto>>(
      `/ess/profile-requests/${id}/review`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  approvals: () =>
    apiRequest<
      ApiSuccessEnvelope<{
        authorized: boolean;
        pendingInboxCount: number;
        submittedCount: number;
        pendingInboxItems: WorkflowInstanceDto[];
        ownSubmittedItems: WorkflowInstanceDto[];
      }>
    >('/ess/approvals'),
  getPreferences: () => apiRequest<ApiSuccessEnvelope<UserPreferenceDto>>('/ess/preferences'),
  updatePreferences: (body: {
    preferredLocale?: 'lo' | 'en';
    preferredTheme?: 'light' | 'dark';
    defaultEssTab?: string | null;
    emailNotifications?: boolean;
    inAppNotifications?: boolean;
  }) =>
    apiRequest<ApiSuccessEnvelope<UserPreferenceDto>>('/ess/preferences', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
};

export const masterDashboardApi = {
  dashboard: (params: {
    variant?: MasterDashboardVariantDto;
    periodPreset?: MasterDatePresetDto;
    from?: string;
    to?: string;
    departmentId?: string;
    crossFilterKey?: string;
    crossFilterValue?: string;
    q?: string;
    sortBy?: 'dateLocal' | 'sourceModule' | 'referenceCode' | 'status' | 'severity';
    sortDir?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString();
    return apiRequest<ApiSuccessEnvelope<MasterDashboardPayload>>(
      `/master-dashboard/dashboard${suffix ? `?${suffix}` : ''}`,
    );
  },
};

export const reportsApi = {
  dashboard: (params: {
    jobStatus?: ReportJobStatusDto | '';
    templateCode?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString();
    return apiRequest<ApiSuccessEnvelope<ReportsDashboardPayload>>(
      `/reports/dashboard${suffix ? `?${suffix}` : ''}`,
    );
  },
  preview: (body: {
    templateCode: string;
    locale?: 'lo' | 'en';
    from?: string;
    to?: string;
    departmentId?: string;
    columns?: string[];
    groupBy?: string | null;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    q?: string;
    page?: number;
    pageSize?: number;
  }) =>
    apiRequest<ApiSuccessEnvelope<ReportPreviewPayload>>('/reports/preview', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  runJob: (body: {
    templateCode: string;
    format: ReportFormatDto;
    locale: 'lo' | 'en';
    mode: 'SYNC' | 'BACKGROUND' | 'AUTO';
    from?: string;
    to?: string;
    departmentId?: string;
    columns?: string[];
    groupBy?: string | null;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    q?: string;
  }) =>
    apiRequest<ApiSuccessEnvelope<ReportJobRowDto>>('/reports/run', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getJob: (id: string) => apiRequest<ApiSuccessEnvelope<ReportJobRowDto>>(`/reports/jobs/${id}`),
  retryJob: (id: string) =>
    apiRequest<ApiSuccessEnvelope<ReportJobRowDto>>(`/reports/jobs/${id}/retry`, {
      method: 'POST',
    }),
  createSchedule: (body: {
    templateCode: string;
    titleLo: string;
    titleEn: string;
    frequency: ReportScheduleFrequencyDto;
    dayOfWeek?: number | null;
    dayOfMonth?: number | null;
    timeLocal: string;
    format: ReportFormatDto;
    locale: 'lo' | 'en';
    departmentId?: string | null;
    columns?: string[];
    groupBy?: string | null;
    sortBy?: string | null;
    sortDir?: 'asc' | 'desc';
    q?: string;
    recipientUserIds: string[];
  }) =>
    apiRequest<ApiSuccessEnvelope<ReportScheduleDto>>('/reports/schedules', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSchedule: (
    id: string,
    body: {
      isActive?: boolean;
      frequency?: ReportScheduleFrequencyDto;
      timeLocal?: string;
      format?: ReportFormatDto;
      locale?: 'lo' | 'en';
      recipientUserIds?: string[];
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<ReportScheduleDto>>(`/reports/schedules/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteSchedule: (id: string) =>
    apiRequest<ApiSuccessEnvelope<{ deleted: true }>>(`/reports/schedules/${id}`, {
      method: 'DELETE',
    }),
  runScheduleNow: (id: string) =>
    apiRequest<ApiSuccessEnvelope<ReportJobRowDto>>(`/reports/schedules/${id}/run-now`, {
      method: 'POST',
    }),
};

export const operationsApi = {
  getPublicMaintenance: () =>
    apiRequest<ApiSuccessEnvelope<MaintenanceModeStateDto>>('/health/maintenance'),
  getStatus: () =>
    apiRequest<ApiSuccessEnvelope<AdminOperationsStatusPayload>>('/admin/operations/status'),
  setMaintenance: (body: UpdateMaintenanceModeDto) =>
    apiRequest<ApiSuccessEnvelope<MaintenanceModeStateDto>>('/admin/operations/maintenance', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  runMonitorCheck: () =>
    apiRequest<ApiSuccessEnvelope<AdminOperationsStatusPayload>>(
      '/admin/operations/monitor-check',
      {
        method: 'POST',
      },
    ),
};

export const vehiclesApi = {
  dashboard: (params: {
    from?: string;
    to?: string;
    departmentId?: string;
    vehicleId?: string;
    status?: string;
    scopeView?: 'ALL' | 'MY' | 'DEPARTMENT';
    search?: string;
    crossFilterKey?: string;
    crossFilterValue?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    const suffix = qs.toString();
    return apiRequest<
      ApiSuccessEnvelope<VehicleDashboardPayload> & {
        meta: {
          appliedScope: DataScope;
          lastUpdatedUtc: string;
          timezone: 'Asia/Vientiane';
          correlationId: string;
        };
      }
    >(`/vehicles/dashboard${suffix ? `?${suffix}` : ''}`);
  },
  availability: (params: { from: string; to: string; vehicleId?: string }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    });
    return apiRequest<
      ApiSuccessEnvelope<{
        fromDateLocal: string;
        toDateLocal: string;
        privacyNotice: { gpsCollectionDisabled: boolean; messageLo: string; messageEn: string };
        vehicles: VehicleDto[];
        drivers: DriverDto[];
        slots: VehicleAvailabilitySlotDto[];
      }>
    >(`/vehicles/availability?${qs.toString()}`);
  },
  listVehicles: () => apiRequest<ApiSuccessEnvelope<VehicleDto[]>>('/vehicles'),
  getDetail: (id: string) =>
    apiRequest<ApiSuccessEnvelope<VehicleDetailPayload>>(`/vehicles/${id}`),
  createVehicle: (body: {
    vehicleCode: string;
    plateNumber: string;
    make: string;
    model: string;
    year?: number | null;
    colorLo?: string | null;
    colorEn?: string | null;
    vehicleType?: VehicleTypeDto;
    fuelType?: VehicleFuelTypeDto;
    capacitySeats?: number;
    departmentId?: string | null;
    odometerKm?: number;
    registrationExpiryDate?: string | null;
    insuranceExpiryDate?: string | null;
    inspectionExpiryDate?: string | null;
    nextMaintenanceDate?: string | null;
    nextMaintenanceKm?: number | null;
    status?: VehicleStatusDto;
    notes?: string | null;
  }) =>
    apiRequest<ApiSuccessEnvelope<VehicleDto>>('/vehicles', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateVehicle: (
    id: string,
    body: {
      plateNumber?: string;
      make?: string;
      model?: string;
      year?: number | null;
      colorLo?: string | null;
      colorEn?: string | null;
      vehicleType?: VehicleTypeDto;
      fuelType?: VehicleFuelTypeDto;
      capacitySeats?: number;
      departmentId?: string | null;
      odometerKm?: number;
      registrationExpiryDate?: string | null;
      insuranceExpiryDate?: string | null;
      inspectionExpiryDate?: string | null;
      nextMaintenanceDate?: string | null;
      nextMaintenanceKm?: number | null;
      status?: VehicleStatusDto;
      notes?: string | null;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<VehicleDto>>(`/vehicles/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  listDrivers: () => apiRequest<ApiSuccessEnvelope<DriverDto[]>>('/vehicles/drivers/list'),
  createDriver: (body: {
    driverCode: string;
    employeeId: string;
    licenseNumber: string;
    licenseCategory?: string;
    licenseExpiryDate: string;
    isAvailable?: boolean;
    notes?: string | null;
  }) =>
    apiRequest<ApiSuccessEnvelope<DriverDto>>('/vehicles/drivers', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateDriver: (
    id: string,
    body: {
      licenseNumber?: string;
      licenseCategory?: string;
      licenseExpiryDate?: string;
      isAvailable?: boolean;
      notes?: string | null;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<DriverDto>>(`/vehicles/drivers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  createBooking: (body: {
    departmentId?: string;
    vehicleId?: string | null;
    driverId?: string | null;
    purposeLo: string;
    purposeEn: string;
    destinationLo: string;
    destinationEn: string;
    passengerCount?: number;
    requiresDriver?: boolean;
    departureAtUtc: string;
    returnAtUtc: string;
    notes?: string | null;
    submitForApproval?: boolean;
  }) =>
    apiRequest<ApiSuccessEnvelope<VehicleBookingRowDto>>('/vehicles/requests', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateBooking: (
    id: string,
    body: {
      vehicleId?: string | null;
      driverId?: string | null;
      purposeLo?: string;
      purposeEn?: string;
      destinationLo?: string;
      destinationEn?: string;
      passengerCount?: number;
      requiresDriver?: boolean;
      departureAtUtc?: string;
      returnAtUtc?: string;
      notes?: string | null;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<VehicleBookingRowDto>>(`/vehicles/requests/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  assignBooking: (id: string, body: { vehicleId: string; driverId?: string | null }) =>
    apiRequest<ApiSuccessEnvelope<VehicleBookingRowDto>>(`/vehicles/requests/${id}/assign`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  resubmitBooking: (id: string, body: { comment?: string } = {}) =>
    apiRequest<ApiSuccessEnvelope<VehicleBookingRowDto>>(`/vehicles/requests/${id}/resubmit`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  cancelBooking: (id: string, body: { reason: string }) =>
    apiRequest<ApiSuccessEnvelope<VehicleBookingRowDto>>(`/vehicles/requests/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  dispatchBooking: (
    id: string,
    body: {
      vehicleId?: string;
      driverId?: string | null;
      startOdometerKm: number;
      actualDepartureAtUtc?: string;
      notes?: string | null;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<VehicleBookingRowDto>>(`/vehicles/requests/${id}/dispatch`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  returnBooking: (
    id: string,
    body: {
      endOdometerKm: number;
      actualReturnAtUtc?: string;
      conditionNotes?: string | null;
      flagForMaintenance?: boolean;
      fuelRefill?: {
        odometerKm: number;
        liters: number;
        unitPrice: number;
        stationName?: string | null;
        receiptFileId?: string | null;
      } | null;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<VehicleBookingRowDto>>(`/vehicles/requests/${id}/return`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createFuelLog: (body: {
    vehicleId: string;
    vehicleRequestId?: string | null;
    tripLogId?: string | null;
    driverId?: string | null;
    fueledAtUtc?: string;
    odometerKm: number;
    liters: number;
    unitPrice: number;
    fuelType?: VehicleFuelTypeDto;
    stationName?: string | null;
    receiptFileId?: string | null;
    notes?: string | null;
  }) =>
    apiRequest<ApiSuccessEnvelope<VehicleFuelLogDto>>('/vehicles/fuel', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createMaintenanceLog: (body: {
    vehicleId: string;
    maintenanceType: VehicleMaintenanceTypeDto;
    status?: VehicleMaintenanceStatusDto;
    scheduledDateLocal: string;
    completedDateLocal?: string | null;
    vendorName?: string | null;
    descriptionLo: string;
    descriptionEn: string;
    odometerKm?: number;
    nextServiceKm?: number | null;
    nextServiceDateLocal?: string | null;
    costAmount?: number;
    receiptFileId?: string | null;
    putVehicleInMaintenance?: boolean;
  }) =>
    apiRequest<ApiSuccessEnvelope<VehicleMaintenanceLogDto>>('/vehicles/maintenance', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateMaintenanceLog: (
    id: string,
    body: {
      status?: VehicleMaintenanceStatusDto;
      completedDateLocal?: string | null;
      vendorName?: string | null;
      descriptionLo?: string;
      descriptionEn?: string;
      odometerKm?: number;
      nextServiceKm?: number | null;
      nextServiceDateLocal?: string | null;
      costAmount?: number;
      receiptFileId?: string | null;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<VehicleMaintenanceLogDto>>(`/vehicles/maintenance/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  sweepReminders: () =>
    apiRequest<ApiSuccessEnvelope<{ remindersCount: number; notificationsCreated: number }>>(
      '/vehicles/reminders/sweep',
      { method: 'POST' },
    ),
};

export const leaveApi = {
  dashboard: (params?: {
    from?: string;
    to?: string;
    year?: number;
    departmentId?: string;
    leaveTypeId?: string;
    status?: string;
    scopeView?: 'ALL' | 'MY' | 'DEPARTMENT';
    search?: string;
    crossFilterKey?: string;
    crossFilterValue?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
  }) => {
    const q = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== '') q.set(k, String(v));
      });
    }
    const qs = q.toString();
    return apiRequest<ApiSuccessEnvelope<LeaveDashboardPayload>>(
      `/leave/dashboard${qs ? `?${qs}` : ''}`,
    );
  },
  calendar: (params: { from: string; to: string; departmentId?: string; leaveTypeId?: string }) => {
    const q = new URLSearchParams({ from: params.from, to: params.to });
    if (params.departmentId) q.set('departmentId', params.departmentId);
    if (params.leaveTypeId) q.set('leaveTypeId', params.leaveTypeId);
    return apiRequest<ApiSuccessEnvelope<LeaveCalendarEntryDto[]>>(
      `/leave/calendar?${q.toString()}`,
    );
  },
  listTypes: (includeInactive = false) =>
    apiRequest<ApiSuccessEnvelope<LeaveTypeDto[]>>(
      `/leave/types${includeInactive ? '?includeInactive=true' : ''}`,
    ),
  createType: (body: {
    code: string;
    nameLo: string;
    nameEn: string;
    descriptionLo?: string | null;
    descriptionEn?: string | null;
    isPaid?: boolean;
    allowHalfDay?: boolean;
    isDeductible?: boolean;
    requiresAttachment?: boolean;
    attachmentRequiredAfterDays?: number | null;
    defaultAnnualQuotaDays?: number;
    maxCarryoverDays?: number;
    accrualMode?: LeaveAccrualModeDto;
    minAdvanceDays?: number;
    sortOrder?: number;
    isPlaceholder?: boolean;
    isActive?: boolean;
  }) =>
    apiRequest<ApiSuccessEnvelope<LeaveTypeDto>>('/leave/types', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateType: (
    id: string,
    body: {
      nameLo?: string;
      nameEn?: string;
      descriptionLo?: string | null;
      descriptionEn?: string | null;
      isPaid?: boolean;
      allowHalfDay?: boolean;
      isDeductible?: boolean;
      requiresAttachment?: boolean;
      attachmentRequiredAfterDays?: number | null;
      defaultAnnualQuotaDays?: number;
      maxCarryoverDays?: number;
      accrualMode?: LeaveAccrualModeDto;
      minAdvanceDays?: number;
      sortOrder?: number;
      isPlaceholder?: boolean;
      isActive?: boolean;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<LeaveTypeDto>>(`/leave/types/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  listPolicies: () => apiRequest<ApiSuccessEnvelope<LeavePolicyDto[]>>('/leave/policies'),
  createPolicy: (body: {
    code: string;
    leaveTypeId: string;
    departmentId?: string | null;
    nameLo: string;
    nameEn: string;
    annualQuotaDays: number;
    accrualMode?: LeaveAccrualModeDto;
    maxCarryoverDays?: number;
    minTenureMonths?: number;
    requiresAttachmentAfterDays?: number | null;
    effectiveFromYear?: number;
    carryoverExpiryMonth?: number | null;
    carryoverExpiryDay?: number | null;
    entitlementExpiresOn?: string | null;
    isPlaceholder?: boolean;
    isApprovedPolicy?: boolean;
    isActive?: boolean;
  }) =>
    apiRequest<ApiSuccessEnvelope<LeavePolicyDto>>('/leave/policies', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  approvePolicy: (id: string) =>
    apiRequest<ApiSuccessEnvelope<LeavePolicyDto>>(`/leave/policies/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  listEntitlements: (params?: { year?: number; employeeId?: string; departmentId?: string }) => {
    const q = new URLSearchParams();
    if (params?.year) q.set('year', String(params.year));
    if (params?.employeeId) q.set('employeeId', params.employeeId);
    if (params?.departmentId) q.set('departmentId', params.departmentId);
    const qs = q.toString();
    return apiRequest<ApiSuccessEnvelope<import('@moffice/types').LeaveEntitlementDto[]>>(
      `/leave/entitlements${qs ? `?${qs}` : ''}`,
    );
  },
  createEntitlement: (body: {
    employeeId: string;
    leaveTypeId: string;
    leavePolicyId?: string | null;
    year: number;
    entitledDays: number;
    carriedOverDays?: number;
    validFromLocal: string;
    expiresAtLocal?: string | null;
    note?: string | null;
  }) =>
    apiRequest<ApiSuccessEnvelope<import('@moffice/types').LeaveEntitlementDto>>(
      '/leave/entitlements',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  expireSweep: (body: { asOfDateLocal?: string; year?: number } = {}) =>
    apiRequest<ApiSuccessEnvelope<{ expiredCount: number; asOfDateLocal: string }>>(
      '/leave/entitlements/expire-sweep',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  listTransactions: (params?: { employeeId?: string; departmentId?: string; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.employeeId) q.set('employeeId', params.employeeId);
    if (params?.departmentId) q.set('departmentId', params.departmentId);
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest<ApiSuccessEnvelope<import('@moffice/types').LeaveBalanceLedgerDto[]>>(
      `/leave/transactions${qs ? `?${qs}` : ''}`,
    );
  },
  listHolidayCalendars: (year?: number) =>
    apiRequest<ApiSuccessEnvelope<import('@moffice/types').HolidayCalendarDto[]>>(
      `/leave/holiday-calendars${year ? `?year=${year}` : ''}`,
    ),
  createHolidayCalendar: (body: {
    code: string;
    year: number;
    nameLo: string;
    nameEn: string;
    departmentId?: string | null;
    isDefault?: boolean;
    isActive?: boolean;
  }) =>
    apiRequest<ApiSuccessEnvelope<import('@moffice/types').HolidayCalendarDto>>(
      '/leave/holiday-calendars',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  listBalances: (params?: { year?: number; employeeId?: string; departmentId?: string }) => {
    const q = new URLSearchParams();
    if (params?.year) q.set('year', String(params.year));
    if (params?.employeeId) q.set('employeeId', params.employeeId);
    if (params?.departmentId) q.set('departmentId', params.departmentId);
    const qs = q.toString();
    return apiRequest<ApiSuccessEnvelope<LeaveBalanceDto[]>>(
      `/leave/balances${qs ? `?${qs}` : ''}`,
    );
  },
  initializeBalances: (body: { year?: number; departmentId?: string | null }) =>
    apiRequest<ApiSuccessEnvelope<{ createdCount: number; year: number }>>(
      '/leave/balances/initialize',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  adjustBalance: (body: {
    employeeId: string;
    leaveTypeId: string;
    year?: number;
    deltaDays: number;
    reason: string;
  }) =>
    apiRequest<ApiSuccessEnvelope<LeaveBalanceDto>>('/leave/balances/adjust', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getRequest: (id: string) =>
    apiRequest<ApiSuccessEnvelope<LeaveRequestDetailDto>>(`/leave/requests/${id}`),
  createRequest: (body: {
    employeeId?: string;
    leaveTypeId: string;
    startDateLocal: string;
    endDateLocal: string;
    startPortion?: LeavePortionDto;
    endPortion?: LeavePortionDto;
    reasonLo: string;
    reasonEn?: string;
    delegateEmployeeId?: string | null;
    handoverNotes?: string | null;
    attachmentFileIds?: string[];
    submitNow?: boolean;
  }) =>
    apiRequest<ApiSuccessEnvelope<LeaveRequestDetailDto>>('/leave/requests', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateRequest: (
    id: string,
    body: Partial<{
      leaveTypeId: string;
      startDateLocal: string;
      endDateLocal: string;
      startPortion: LeavePortionDto;
      endPortion: LeavePortionDto;
      reasonLo: string;
      reasonEn: string;
      delegateEmployeeId: string | null;
      handoverNotes: string | null;
      attachmentFileIds: string[];
      submitNow: boolean;
    }>,
  ) =>
    apiRequest<ApiSuccessEnvelope<LeaveRequestDetailDto>>(`/leave/requests/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  submitRequest: (id: string) =>
    apiRequest<ApiSuccessEnvelope<LeaveRequestDetailDto>>(`/leave/requests/${id}/submit`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  decideRequest: (
    id: string,
    body: { decision: 'APPROVE' | 'REJECT' | 'RETURN'; comment?: string | null },
  ) =>
    apiRequest<ApiSuccessEnvelope<LeaveRequestDetailDto>>(`/leave/requests/${id}/decide`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  cancelRequest: (id: string, body: { reason: string }) =>
    apiRequest<ApiSuccessEnvelope<LeaveRequestDetailDto>>(`/leave/requests/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  requestCancellation: (id: string, body: { reason: string }) =>
    apiRequest<ApiSuccessEnvelope<LeaveRequestDetailDto>>(`/leave/requests/${id}/cancel-request`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  attachmentDownloadUrl: (requestId: string, fileId: string) =>
    `${getApiBaseUrl()}/leave/requests/${requestId}/attachments/${fileId}`,
};

export const overtimeApi = {
  dashboard: (params?: {
    from?: string;
    to?: string;
    departmentId?: string;
    status?: string;
    category?: string;
    scopeView?: 'ALL' | 'MY' | 'DEPARTMENT';
    search?: string;
    crossFilterKey?: string;
    crossFilterValue?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
  }) => {
    const q = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== '') q.set(k, String(v));
      });
    }
    const qs = q.toString();
    return apiRequest<ApiSuccessEnvelope<import('@moffice/types').OvertimeDashboardPayload>>(
      `/overtime/dashboard${qs ? `?${qs}` : ''}`,
    );
  },
  createRequest: (body: {
    employeeId?: string;
    overtimeDateLocal: string;
    startTimeLocal: string;
    endTimeLocal: string;
    category?: import('@moffice/types').OvertimeCategoryDto;
    reasonLo: string;
    reasonEn?: string;
    submitNow?: boolean;
  }) =>
    apiRequest<ApiSuccessEnvelope<import('@moffice/types').OvertimeRequestRowDto>>(
      '/overtime/requests',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  updateRequest: (
    id: string,
    body: Partial<{
      overtimeDateLocal: string;
      startTimeLocal: string;
      endTimeLocal: string;
      category: import('@moffice/types').OvertimeCategoryDto;
      reasonLo: string;
      reasonEn: string;
      submitNow: boolean;
    }>,
  ) =>
    apiRequest<ApiSuccessEnvelope<import('@moffice/types').OvertimeRequestRowDto>>(
      `/overtime/requests/${id}`,
      { method: 'PATCH', body: JSON.stringify(body) },
    ),
  submitRequest: (id: string) =>
    apiRequest<ApiSuccessEnvelope<import('@moffice/types').OvertimeRequestRowDto>>(
      `/overtime/requests/${id}/submit`,
      { method: 'POST', body: JSON.stringify({}) },
    ),
  decideRequest: (
    id: string,
    body: { decision: 'APPROVE' | 'REJECT' | 'RETURN'; comment?: string | null },
  ) =>
    apiRequest<ApiSuccessEnvelope<import('@moffice/types').OvertimeRequestRowDto>>(
      `/overtime/requests/${id}/decide`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  verifyActual: (
    id: string,
    body: { actualVerifiedMinutes?: number; approvedPayableMinutes?: number } = {},
  ) =>
    apiRequest<ApiSuccessEnvelope<import('@moffice/types').OvertimeRequestRowDto>>(
      `/overtime/requests/${id}/verify-actual`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  cancelRequest: (id: string, body: { reason: string }) =>
    apiRequest<ApiSuccessEnvelope<import('@moffice/types').OvertimeRequestRowDto>>(
      `/overtime/requests/${id}/cancel`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
};

export const hrKpiApi = {
  dashboard: (params?: {
    cycleId?: string;
    departmentId?: string;
    status?: string;
    scopeView?: 'ALL' | 'MY' | 'DEPARTMENT';
    search?: string;
    crossFilterKey?: string;
    crossFilterValue?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
  }) => {
    const q = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== '') q.set(k, String(v));
      });
    }
    const qs = q.toString();
    return apiRequest<ApiSuccessEnvelope<KpiDashboardPayload>>(
      `/hr/kpi/dashboard${qs ? `?${qs}` : ''}`,
    );
  },
  listCycles: () => apiRequest<ApiSuccessEnvelope<KpiCycleDto[]>>('/hr/kpi/cycles'),
  createCycle: (body: {
    cycleCode: string;
    year: number;
    nameLo: string;
    nameEn: string;
    startDateLocal: string;
    endDateLocal: string;
    status?: KpiCycleStatusDto;
    departmentId?: string | null;
  }) =>
    apiRequest<ApiSuccessEnvelope<KpiCycleDto>>('/hr/kpi/cycles', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateCycle: (
    id: string,
    body: Partial<{
      nameLo: string;
      nameEn: string;
      startDateLocal: string;
      endDateLocal: string;
      status: KpiCycleStatusDto;
    }>,
  ) =>
    apiRequest<ApiSuccessEnvelope<KpiCycleDto>>(`/hr/kpi/cycles/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  addTemplate: (body: {
    cycleId: string;
    code: string;
    titleLo: string;
    titleEn: string;
    descriptionLo?: string | null;
    descriptionEn?: string | null;
    category?: KpiMetricCategoryDto;
    weightPct: number;
    targetValue: number;
    unitLabel?: string;
    departmentId?: string | null;
  }) =>
    apiRequest<ApiSuccessEnvelope<KpiMetricTemplateDto>>('/hr/kpi/templates', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createEvaluation: (body: {
    cycleId: string;
    employeeId: string;
    reviewerEmployeeId?: string | null;
  }) =>
    apiRequest<ApiSuccessEnvelope<KpiEvaluationDetailDto>>('/hr/kpi/evaluations', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getEvaluation: (id: string) =>
    apiRequest<ApiSuccessEnvelope<KpiEvaluationDetailDto>>(`/hr/kpi/evaluations/${id}`),
  history: (employeeId: string) =>
    apiRequest<ApiSuccessEnvelope<import('@moffice/types').KpiEvaluationRowDto[]>>(
      `/hr/kpi/history/${employeeId}`,
    ),
  submitSelfAssessment: (
    id: string,
    body: {
      employeeComment?: string | null;
      submitForReview?: boolean;
      items: Array<{
        id: string;
        selfActualValue?: number | null;
        selfScore: number;
        notes?: string | null;
      }>;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<KpiEvaluationDetailDto>>(
      `/hr/kpi/evaluations/${id}/self-assessment`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  submitManagerReview: (
    id: string,
    body: {
      managerComment?: string | null;
      hrComment?: string | null;
      submitForApproval?: boolean;
      items: Array<{
        id: string;
        managerActualValue?: number | null;
        managerScore: number;
        notes?: string | null;
      }>;
    },
  ) =>
    apiRequest<ApiSuccessEnvelope<KpiEvaluationDetailDto>>(
      `/hr/kpi/evaluations/${id}/manager-review`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
};
