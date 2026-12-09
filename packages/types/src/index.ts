export type Locale = 'lo' | 'en';

export type DataScope = 'GLOBAL' | 'DEPARTMENT' | 'ASSIGNED' | 'OWN';

export type PermissionAction =
  | 'VIEW'
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'APPROVE'
  | 'REJECT'
  | 'EXPORT'
  | 'ASSIGN'
  | 'MANAGE'
  | 'AUDIT';

export type SecuritySeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type ModuleCode =
  | 'M01'
  | 'M02'
  | 'M03'
  | 'M04'
  | 'M05'
  | 'M06'
  | 'M07'
  | 'M08'
  | 'M09'
  | 'M10'
  | 'M11'
  | 'M12'
  | 'M13'
  | 'M14'
  | 'M15';

export interface ApiFieldError {
  field: string;
  code: string;
  messageKey: string;
  message?: string;
}

export interface ApiProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  messageKey: string;
  detail: string;
  correlationId: string;
  timestampUtc: string;
  path?: string;
  errors?: ApiFieldError[];
}

export interface ApiMeta {
  lastUpdatedUtc: string;
  timezone: 'Asia/Vientiane';
  correlationId: string;
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
  appliedScope?: DataScope;
}

export interface ApiSuccessEnvelope<T> {
  data: T;
  meta: ApiMeta;
}

export type DependencyStatus = 'up' | 'down' | 'degraded' | 'not_configured';

export interface ServiceReadinessReport {
  status: 'ok' | 'degraded' | 'error';
  service: string;
  version: string;
  environment: string;
  timezone: 'Asia/Vientiane';
  timestampUtc: string;
  uptimeSeconds: number;
  correlationId: string;
  checks: {
    database: { status: DependencyStatus; latencyMs?: number; detail?: string };
    redis: { status: DependencyStatus; latencyMs?: number; detail?: string };
    queue: { status: DependencyStatus; detail?: string };
    storage: { status: DependencyStatus; driver: string; detail?: string };
  };
}

export interface DepartmentDto {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
  sortOrder: number;
  isActive: boolean;
}

export interface FoundationOverview {
  organization: {
    code: string;
    nameLo: string;
    nameEn: string;
    defaultLocale: Locale;
    timezone: string;
  };
  counts: {
    departments: number;
    positions: number;
    roles: number;
    permissions: number;
    users: number;
    employees: number;
  };
  departments: DepartmentDto[];
  modules: Array<{
    code: ModuleCode;
    route: string;
    phase: string;
    foundationReady: boolean;
  }>;
}

export interface StoragePresignResult {
  objectKey: string;
  driver: 's3' | 'local-private';
  expiresAtUtc: string;
  method: 'GET' | 'PUT';
  url: string;
}

export interface EffectivePermissionGrant {
  code: string;
  moduleCode: string;
  action: PermissionAction;
  dataScope: DataScope;
  departmentScopeIds: string[];
}

export interface AuthenticatedUserProfile {
  id: string;
  username: string;
  email: string;
  displayNameLo: string;
  displayNameEn: string;
  employeeId: string | null;
  departmentId: string | null;
  departmentCode: string | null;
  mfaEnabled: boolean;
  mfaRecommended: boolean;
  mustChangePassword: boolean;
  sessionId: string;
  roles: Array<{
    id: string;
    code: string;
    nameLo: string;
    nameEn: string;
    departmentScopeId: string | null;
    departmentCode: string | null;
  }>;
  permissions: EffectivePermissionGrant[];
}

export interface LoginResponse {
  mfaRequired: boolean;
  mfaChallengeToken?: string;
  accessToken?: string;
  csrfToken?: string;
  user?: AuthenticatedUserProfile;
}

export interface MfaSetupResponse {
  otpauthUri: string;
  qrCodeDataUrl: string;
  secretMasked: string;
  setupToken: string;
}

export interface DashboardKpiItem {
  key: string;
  labelKey: string;
  value: number;
  unit?: 'count' | 'percent';
  drillDownFilterKey?: string;
  drillDownFilterValue?: string;
}

export interface ChartBucketItem {
  key: string;
  label: string;
  labelLo?: string;
  labelEn?: string;
  value: number;
  extra?: Record<string, number>;
}

export interface UserRowDto {
  id: string;
  username: string;
  email: string;
  displayNameLo: string;
  displayNameEn: string;
  employeeId: string | null;
  departmentId: string | null;
  departmentCode: string | null;
  departmentNameLo: string | null;
  departmentNameEn: string | null;
  isActive: boolean;
  isLocked: boolean;
  lockedReason: string | null;
  mfaEnabled: boolean;
  failedAttempts: number;
  lastLoginAt: string | null;
  createdAt: string;
  roles: Array<{
    roleId: string;
    roleCode: string;
    roleNameLo: string;
    roleNameEn: string;
    departmentScopeId: string | null;
    departmentCode: string | null;
  }>;
}

export interface UsersDashboardPayload {
  kpis: DashboardKpiItem[];
  charts: {
    byDepartment: ChartBucketItem[];
    byStatus: ChartBucketItem[];
  };
  table: {
    items: UserRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  departments: DepartmentDto[];
}

export interface PermissionDto {
  id: string;
  code: string;
  moduleCode: string;
  resource: string;
  action: PermissionAction;
  descriptionLo: string;
  descriptionEn: string;
}

export interface RoleDto {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
  defaultScope: DataScope;
  isSystem: boolean;
  isActive: boolean;
  userCount: number;
  permissions: Array<{
    permissionId: string;
    permissionCode: string;
    dataScope: DataScope;
  }>;
}

export interface UserSessionDto {
  id: string;
  userId: string;
  username: string;
  displayNameLo: string;
  displayNameEn: string;
  departmentId: string | null;
  departmentCode: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  lastActiveAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
  createdAt: string;
  isCurrent: boolean;
}

export interface SecurityAuditRowDto {
  id: string;
  source: 'SECURITY_EVENT' | 'AUDIT_LOG';
  eventType: string;
  severity: SecuritySeverity;
  actorUserId: string | null;
  username: string | null;
  departmentCode: string | null;
  ipAddress: string | null;
  correlationId: string | null;
  occurredAt: string;
  detailsSummary: string;
}

export interface SecurityAuditDashboardPayload {
  kpis: DashboardKpiItem[];
  canManageBackups?: boolean;
  charts: {
    authTimeline: Array<{
      date: string;
      success: number;
      failed: number;
    }>;
    bySeverity: ChartBucketItem[];
    byEventType: ChartBucketItem[];
    mfaCoveragePercent?: number;
    heatmapByHourSeverity?: Array<[number, number, number]>;
    calendarDensity?: Array<[string, number]>;
  };
  auditActivity?: {
    totalAuditLogs24h: number;
    recentAuditLogs: SecurityAuditActivityItemDto[];
  };
  integrationHealth?: SecurityIntegrationHealthDto;
  backupStatus?: {
    policy: BackupPolicyDto | null;
    encryptionEnabled: boolean;
    recentJobs: BackupJobDto[];
    lastSuccessfulBackupAtUtc: string | null;
    lastVerifiedRestoreAtUtc: string | null;
  };
  table: {
    items: SecurityAuditRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  departments: DepartmentDto[];
}

export type SearchResultCategory =
  | 'MODULE'
  | 'USER'
  | 'ROLE'
  | 'DEPARTMENT'
  | 'SECURITY_EVENT'
  | 'APPROVAL'
  | 'DOCUMENT'
  | 'TASK'
  | 'PROJECT'
  | 'MEETING'
  | 'MEETING_ROOM'
  | 'VEHICLE'
  | 'VEHICLE_BOOKING'
  | 'LEAVE_REQUEST'
  | 'OVERTIME_REQUEST'
  | 'KPI_EVALUATION';

export interface SearchResultItemDto {
  id: string;
  category: SearchResultCategory;
  titleLo: string;
  titleEn: string;
  subtitleLo: string;
  subtitleEn: string;
  route: string;
  moduleCode?: ModuleCode;
}

export interface GlobalSearchResponseDto {
  query: string;
  appliedScope: DataScope;
  results: SearchResultItemDto[];
}

export interface NotificationDto {
  id: string;
  moduleCode: ModuleCode;
  titleLo: string;
  titleEn: string;
  messageLo: string;
  messageEn: string;
  severity: SecuritySeverity;
  linkRoute: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationsListDto {
  items: NotificationDto[];
  unreadCount: number;
  total: number;
}

export interface WidgetPreferenceDto {
  moduleCode: ModuleCode;
  hiddenWidgetIds: string[];
  widgetOrder: string[];
  compactDensity: boolean;
  updatedAt: string | null;
}

export interface FileObjectDto {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  moduleCode: ModuleCode;
  status: 'PENDING' | 'ACTIVE' | 'ARCHIVED' | 'DELETED';
  sha256: string | null;
  createdAt: string;
}

export interface TimelineItemDto {
  id: string;
  title: string;
  subtitle?: string;
  actor?: string;
  timestampIso: string;
  status?: 'APPROVED' | 'REJECTED' | 'PENDING' | 'SUBMITTED' | 'INFO' | 'WARNING' | 'DANGER';
  metadata?: string;
}

export type EmploymentStatusDto = 'ACTIVE' | 'PROBATION' | 'ON_LEAVE' | 'SUSPENDED' | 'TERMINATED';
export type GenderDto = 'MALE' | 'FEMALE' | 'OTHER';
export type ContractTypeDto = 'PERMANENT' | 'FIXED_TERM' | 'PROBATION' | 'CONSULTANT';
export type ContractStatusDto = 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED' | 'TERMINATED';
export type EmployeeDocTypeDto =
  'NATIONAL_ID' | 'CV' | 'CONTRACT' | 'CERTIFICATE' | 'PHOTO' | 'OTHER';
export type EmploymentHistoryEventTypeDto =
  | 'HIRED'
  | 'PROMOTED'
  | 'TRANSFERRED'
  | 'CONTRACT_RENEWED'
  | 'STATUS_CHANGED'
  | 'MANAGER_CHANGED'
  | 'DEACTIVATED'
  | 'REACTIVATED';

export interface JobGradeDto {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
  rankOrder: number;
}

export interface HrPositionDto {
  id: string;
  code: string;
  titleLo: string;
  titleEn: string;
  departmentId: string | null;
  departmentCode: string | null;
  jobGradeId: string | null;
  jobGradeCode: string | null;
  jobGradeNameLo: string | null;
  jobGradeNameEn: string | null;
  employeeCount: number;
  isActive: boolean;
}

export interface HrDepartmentDto {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
  descriptionLo: string | null;
  descriptionEn: string | null;
  parentId: string | null;
  parentCode: string | null;
  headEmployeeId: string | null;
  headEmployeeCode: string | null;
  headEmployeeNameLo: string | null;
  headEmployeeNameEn: string | null;
  sortOrder: number;
  isPlaceholder: boolean;
  isActive: boolean;
  employeeCount: number;
  positionCount: number;
}

export interface EmployeeRowDto {
  id: string;
  employeeCode: string;
  fullNameLo: string;
  fullNameEn: string;
  workEmail: string | null;
  workPhone: string | null;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  positionId: string | null;
  positionCode: string | null;
  positionTitleLo: string | null;
  positionTitleEn: string | null;
  managerId: string | null;
  managerCode: string | null;
  managerNameLo: string | null;
  managerNameEn: string | null;
  employmentStatus: EmploymentStatusDto;
  hireDate: string | null;
  activeContractEndDate: string | null;
  activeContractStatus: ContractStatusDto | null;
  isDemoRecord: boolean;
}

export interface EmploymentHistoryDto {
  id: string;
  eventType: EmploymentHistoryEventTypeDto;
  fromDepartmentCode: string | null;
  toDepartmentCode: string | null;
  fromPositionTitleEn: string | null;
  fromPositionTitleLo: string | null;
  toPositionTitleEn: string | null;
  toPositionTitleLo: string | null;
  fromStatus: EmploymentStatusDto | null;
  toStatus: EmploymentStatusDto | null;
  effectiveDate: string;
  note: string | null;
  changedByUsername: string | null;
  createdAt: string;
}

export interface EmployeeContractDto {
  id: string;
  contractNo: string;
  contractType: ContractTypeDto;
  startDate: string;
  endDate: string | null;
  status: ContractStatusDto;
  fileObjectId: string | null;
  fileName: string | null;
  notes: string | null;
  createdAt: string;
}

export interface EmployeeDocumentDto {
  id: string;
  docType: EmployeeDocTypeDto;
  titleLo: string;
  titleEn: string;
  fileObjectId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  isConfidential: boolean;
  createdAt: string;
}

export interface EmployeeContactDto {
  id: string;
  contactName: string;
  relationshipLo: string;
  relationshipEn: string;
  phone: string;
  alternatePhone: string | null;
  email: string | null;
  address: string | null;
  isEmergency: boolean;
  isPrimary: boolean;
}

export interface EmployeeDetailDto extends EmployeeRowDto {
  gender: GenderDto | null;
  terminatedAt: string | null;
  deactivationReason: string | null;
  canViewPii: boolean;
  dateOfBirth: string | null;
  nationalId: string | null;
  personalPhone: string | null;
  addressLo: string | null;
  addressEn: string | null;
  salaryGradeNote: string | null;
  directReports: Array<{
    id: string;
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    positionTitleLo: string | null;
    positionTitleEn: string | null;
    employmentStatus: EmploymentStatusDto;
  }>;
  employmentHistory: EmploymentHistoryDto[];
  contracts: EmployeeContractDto[];
  documents: EmployeeDocumentDto[];
  contacts: EmployeeContactDto[];
}

export interface HrDashboardPayload {
  kpis: DashboardKpiItem[];
  charts: {
    byDepartment: ChartBucketItem[];
    byStatus: ChartBucketItem[];
    byAgeGroup: ChartBucketItem[];
    byServiceYears: ChartBucketItem[];
    departmentComparison: Array<{
      departmentCode: string;
      active: number;
      otherStatus: number;
      expiringContracts: number;
    }>;
    newHiresTrend: Array<{
      month: string;
      count: number;
    }>;
  };
  expiringContracts: Array<{
    id: string;
    employeeId: string;
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    departmentCode: string;
    contractNo: string;
    contractType: ContractTypeDto;
    endDate: string;
    status: ContractStatusDto;
  }>;
  table: {
    items: EmployeeRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  departments: DepartmentDto[];
  positions: HrPositionDto[];
  canViewPii: boolean;
}

export interface OrgChartDepartmentNode {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
  parentId: string | null;
  employeeCount: number;
  head: {
    id: string;
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    positionTitleLo: string | null;
    positionTitleEn: string | null;
  } | null;
  employees: Array<{
    id: string;
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    managerId: string | null;
    positionTitleLo: string | null;
    positionTitleEn: string | null;
    employmentStatus: EmploymentStatusDto;
  }>;
  children: OrgChartDepartmentNode[];
}

export type HrImportRowStatus =
  'VALID' | 'DUPLICATE_IN_FILE' | 'DUPLICATE_IN_DB' | 'VALIDATION_ERROR';

export interface HrImportPreviewRow {
  rowNumber: number;
  status: HrImportRowStatus;
  errors: string[];
  data: {
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    departmentCode: string;
    positionCode?: string;
    managerCode?: string;
    workEmail?: string;
    employmentStatus: EmploymentStatusDto;
    hireDate?: string;
    dateOfBirth?: string;
    gender?: GenderDto;
    contractNo?: string;
    contractType?: ContractTypeDto;
    contractStartDate?: string;
    contractEndDate?: string;
  };
}

export interface HrImportPreviewResponseDto {
  fileObjectId: string;
  fileName: string;
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  canCommit: boolean;
  rows: HrImportPreviewRow[];
}

export interface HrImportCommitResultDto {
  importedCount: number;
  contractsCreatedCount: number;
  employeeCodes: string[];
}

export type AttendanceStatusDto =
  | 'PRESENT'
  | 'LATE'
  | 'LEAVE'
  | 'ABSENT'
  | 'HOLIDAY'
  | 'BUSINESS_TRIP'
  | 'MISSING_PUNCH'
  | 'NOT_YET_DUE';

export type AttendancePunchSourceDto =
  'MANUAL_IMPORT' | 'MANUAL_ENTRY' | 'CORRECTION' | 'DEVICE_SYNC' | 'WEB_CHECK' | 'USB_IMPORT';

export type AttendanceVerifyModeDto = 'FINGERPRINT' | 'CARD' | 'PIN' | 'MANUAL' | 'IMPORT';
export type AttendanceInOutStateDto = 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_OUT' | 'BREAK_IN' | 'AUTO';
export type AttendanceCorrectionTypeDto =
  'MISSING_CHECK_IN' | 'MISSING_CHECK_OUT' | 'MISSING_BOTH' | 'TIME_ADJUSTMENT' | 'BUSINESS_TRIP';
export type CorrectionApprovalStatusDto =
  'PENDING' | 'RETURNED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type HolidayScopeDto = 'NATIONAL' | 'ORGANIZATION' | 'DEPARTMENT';

export interface WorkScheduleDto {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
  timezone: string;
  workingDays: number[];
  evaluationCutoffLocal: string;
  duplicateDebounceSeconds: number;
  overtimeMinMinutes: number;
  overtimeMaxDailyMinutes: number;
  departmentId: string | null;
  departmentCode: string | null;
  isPlaceholder: boolean;
  isDefault: boolean;
  isActive: boolean;
  shiftCount?: number;
}

export interface ShiftDto {
  id: string;
  workScheduleId: string;
  workScheduleCode?: string;
  code: string;
  nameLo: string;
  nameEn: string;
  startTimeLocal: string;
  endTimeLocal: string;
  isOvernight: boolean;
  breakStartLocal: string | null;
  breakEndLocal: string | null;
  breakMinutes: number;
  graceLateMinutes: number;
  graceEarlyLeaveMinutes: number;
  missingCheckoutCutoffMinutes: number;
  standardWorkMinutes: number;
  overtimeEnabled: boolean;
  isPlaceholder: boolean;
  isActive: boolean;
}

export interface EmployeeShiftDto {
  id: string;
  employeeId: string;
  employeeCode: string;
  fullNameLo: string;
  fullNameEn: string;
  departmentCode: string;
  workScheduleId: string;
  workScheduleCode: string;
  shiftId: string;
  shiftCode: string;
  shiftNameLo: string;
  shiftNameEn: string;
  isOvernight: boolean;
  startTimeLocal: string;
  endTimeLocal: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  note: string | null;
}

export interface HolidayDto {
  id: string;
  holidayDate: string;
  year: number;
  nameLo: string;
  nameEn: string;
  scope: HolidayScopeDto;
  departmentId: string | null;
  departmentCode: string | null;
  isPaid: boolean;
  isRecurring: boolean;
  isActive: boolean;
}

export interface AttendanceRawLogDto {
  id: string;
  employeeId: string | null;
  employeeCode: string | null;
  employeeNameLo: string | null;
  employeeNameEn: string | null;
  punchTimeUtc: string;
  punchTimeLocal: string;
  punchType: AttendanceInOutStateDto;
  verifyMode: AttendanceVerifyModeDto;
  source: AttendancePunchSourceDto;
  sourceRef: string | null;
  createdAtUtc: string;
}

export interface AttendanceDailyRowDto {
  id: string;
  employeeId: string;
  employeeCode: string;
  fullNameLo: string;
  fullNameEn: string;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  attendanceDate: string;
  workScheduleId: string | null;
  shiftId: string | null;
  shiftCode: string | null;
  shiftNameLo: string | null;
  shiftNameEn: string | null;
  isOvernight: boolean;
  scheduledStartUtc: string | null;
  scheduledEndUtc: string | null;
  firstInUtc: string | null;
  lastOutUtc: string | null;
  breakMinutes: number;
  workedMinutes: number;
  regularMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  rawPunchCount: number;
  dedupedPunchCount: number;
  status: AttendanceStatusDto;
  isScheduled: boolean;
  hasApprovedLeave: boolean;
  isHoliday: boolean;
  isBusinessTrip: boolean;
  isCorrected: boolean;
  notes: string | null;
  processedAtUtc: string;
}

export interface AttendanceCorrectionDto {
  id: string;
  requestCode: string;
  employeeId: string;
  employeeCode: string;
  fullNameLo: string;
  fullNameEn: string;
  departmentId: string;
  departmentCode: string;
  attendanceDate: string;
  correctionType: AttendanceCorrectionTypeDto;
  requestedCheckInUtc: string | null;
  requestedCheckOutUtc: string | null;
  reason: string;
  destination: string | null;
  attachmentFileId: string | null;
  attachmentFileName: string | null;
  workflowInstanceId: string | null;
  status: CorrectionApprovalStatusDto;
  submittedByUserId: string;
  reviewedByUserId: string | null;
  reviewedByNameLo: string | null;
  reviewedByNameEn: string | null;
  reviewedAtUtc: string | null;
  reviewNote: string | null;
  createdAtUtc: string;
}

export interface AttendanceDashboardPayload {
  kpis: DashboardKpiItem[];
  summary: {
    scheduledCount: number;
    checkedInCount: number;
    onTimeCount: number;
    lateCount: number;
    leaveCount: number;
    missingPunchCount: number;
    absentCount: number;
    holidayCount: number;
    businessTripCount: number;
    notYetDueCount: number;
    attendanceRatePercent: number;
  };
  charts: {
    byStatus: Array<{ name: string; status: AttendanceStatusDto; value: number }>;
    dailyTrend: Array<{
      date: string;
      present: number;
      late: number;
      leaveOrTrip: number;
      missingOrAbsent: number;
      rate: number;
    }>;
    byDepartment: Array<{
      code: string;
      nameLo: string;
      nameEn: string;
      present: number;
      late: number;
      leaveOrTrip: number;
      missingOrAbsent: number;
      attendanceRate: number;
    }>;
    calendarHeatmap: Array<[string, number]>;
    heatmapRange: [string, string];
  };
  table: {
    items: AttendanceDailyRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  departments: DepartmentDto[];
  activeRange: {
    from: string;
    to: string;
  };
}

export interface EmployeeTimesheetPayload {
  period: 'daily' | 'weekly' | 'monthly';
  from: string;
  to: string;
  employee: {
    id: string;
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    departmentCode: string;
    departmentNameLo: string;
    departmentNameEn: string;
    positionTitleLo: string | null;
    positionTitleEn: string | null;
  };
  totals: {
    scheduledDays: number;
    presentDays: number;
    lateDays: number;
    leaveDays: number;
    absentDays: number;
    holidayDays: number;
    businessTripDays: number;
    missingPunchDays: number;
    notYetDueDays: number;
    totalWorkedMinutes: number;
    totalRegularMinutes: number;
    totalLateMinutes: number;
    totalEarlyLeaveMinutes: number;
    totalOvertimeMinutes: number;
    attendanceRatePercent: number;
  };
  days: AttendanceDailyRowDto[];
  rawLogs: AttendanceRawLogDto[];
  corrections: AttendanceCorrectionDto[];
}

export type AttendanceImportRowStatus =
  'VALID' | 'DUPLICATE_IN_FILE' | 'DUPLICATE_IN_DB' | 'VALIDATION_ERROR';

export interface AttendanceImportPreviewRow {
  rowNumber: number;
  status: AttendanceImportRowStatus;
  errors: string[];
  data: {
    employeeCode: string;
    punchDate: string;
    punchTime: string;
    punchTimeUtc: string;
    punchType: AttendanceInOutStateDto;
    note?: string;
  };
}

export interface AttendanceImportPreviewResponseDto {
  fileObjectId: string;
  fileName: string;
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  canCommit: boolean;
  rows: AttendanceImportPreviewRow[];
}

export interface AttendanceImportCommitResultDto {
  insertedRawCount: number;
  processedDailyCount: number;
  affectedDates: string[];
}

// Phase 07: ZKTeco K50 Attendance Integration & Gateway Types
export type DeviceModelDto = 'ZKTECO_K50';
export type DeviceConnectionModeDto = 'TCP_IP' | 'USB_IMPORT' | 'MOCK';
export type DeviceHealthStatusDto = 'ONLINE' | 'OFFLINE' | 'DEGRADED' | 'STANDBY' | 'UNCONFIGURED';
export type HardwareCompatibilityStatusDto =
  'PENDING_PHYSICAL_TEST' | 'PRECHECK_PASSED' | 'PHYSICAL_VERIFIED' | 'FAILED';
export type DeviceSyncTriggerDto =
  | 'SCHEDULED_POLL'
  | 'RECONCILIATION'
  | 'MANUAL_ADMIN'
  | 'USB_UPLOAD'
  | 'WEBHOOK_PUSH'
  | 'RETRY_QUEUE';
export type DeviceSyncStatusDto = 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'BLOCKED';
export type QuarantineStatusDto = 'UNMAPPED' | 'RESOLVED' | 'IGNORED';
export type FailedEventStatusDto = 'PENDING_RETRY' | 'FAILED' | 'RESOLVED' | 'DISMISSED';

export type SupportedReadOnlyDeviceCommand =
  'GET_DEVICE_INFO' | 'GET_DEVICE_TIME' | 'GET_ATTENDANCE_LOGS' | 'GET_DEVICE_USERS';

export interface BiometricDeviceDto {
  id: string;
  deviceCode: string;
  nameLo: string;
  nameEn: string;
  manufacturer: string;
  model: DeviceModelDto;
  serialNumber: string | null;
  connectionMode: DeviceConnectionModeDto;
  locationLabel: string | null;
  departmentId: string | null;
  departmentCode: string | null;
  endpointHostMasked: string | null;
  hasEndpointConfigured: boolean;
  endpointPort: number | null;
  hasCommKeyConfigured: boolean;
  credentialKeyId: string;
  tlsRequired: boolean;
  timezone: string;
  pollingIntervalSec: number;
  reconciliationIntervalSec: number;
  reconciliationWindowMinutes: number;
  clockDriftThresholdSec: number;
  firmwareVersion: string | null;
  sdkVersion: string | null;
  hardwareCompatibilityStatus: HardwareCompatibilityStatusDto;
  readOnlyCommandsVerified: boolean;
  isRealHardwareAuthorized: boolean;
  authorizedByNameLo: string | null;
  authorizedByNameEn: string | null;
  authorizedAtUtc: string | null;
  authorizationNote: string | null;
  isActive: boolean;
  healthStatus: DeviceHealthStatusDto;
  lastHeartbeatAtUtc: string | null;
  lastSuccessfulSyncAtUtc: string | null;
  lastSyncCursorUtc: string | null;
  lastClockDriftSec: number;
  consecutiveFailures: number;
  lastErrorMessage: string | null;
  totalImportedLogs: number;
  unmappedCount: number;
  failedCount: number;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface DeviceCredentialBundleDto {
  deviceId: string;
  deviceCode: string;
  credentialKeyId: string;
  apiKey: string;
  hmacSecret: string;
}

export interface DevicePrecheckReportDto {
  deviceId: string;
  deviceCode: string;
  manufacturer: string;
  model: DeviceModelDto;
  firmwareCompatible: boolean;
  sdkCompatible: boolean;
  networkAuthorized: boolean;
  readOnlyCommandsVerified: boolean;
  physicalAuthorizationGranted: boolean;
  allowedCommands: SupportedReadOnlyDeviceCommand[];
  blockedReason: string | null;
  hardwareCompatibilityStatus: HardwareCompatibilityStatusDto;
  checkedAtUtc: string;
}

export interface DeviceUserMappingDto {
  id: string;
  deviceId: string;
  deviceCode: string;
  deviceUserId: string;
  deviceUserNameRaw: string | null;
  employeeId: string;
  employeeCode: string;
  fullNameLo: string;
  fullNameEn: string;
  departmentCode: string;
  isActive: boolean;
  createdAtUtc: string;
}

export interface DeviceSyncJobDto {
  id: string;
  deviceId: string;
  deviceCode: string;
  triggerType: DeviceSyncTriggerDto;
  adapterType: DeviceConnectionModeDto;
  status: DeviceSyncStatusDto;
  startedAtUtc: string;
  finishedAtUtc: string | null;
  cursorFromUtc: string | null;
  cursorToUtc: string | null;
  fetchedCount: number;
  insertedCount: number;
  duplicateCount: number;
  quarantinedCount: number;
  failedCount: number;
  clockDriftSec: number;
  queuePendingCount: number;
  correlationId: string | null;
  errorMessage: string | null;
}

export interface AttendanceQuarantineEventDto {
  id: string;
  deviceId: string;
  deviceCode: string;
  syncJobId: string | null;
  deviceUserId: string;
  deviceUserNameRaw: string | null;
  punchTimeUtc: string;
  punchTimeLocal: string;
  rawDeviceTimestamp: string;
  verifyMode: AttendanceVerifyModeDto;
  inOutState: AttendanceInOutStateDto;
  status: QuarantineStatusDto;
  resolvedEmployeeId: string | null;
  resolvedEmployeeCode: string | null;
  resolvedEmployeeNameLo: string | null;
  resolvedEmployeeNameEn: string | null;
  resolvedAtUtc: string | null;
  createdAtUtc: string;
}

export interface DeviceFailedEventDto {
  id: string;
  deviceId: string;
  deviceCode: string;
  syncJobId: string | null;
  externalEventId: string | null;
  deviceUserId: string | null;
  errorCode: string;
  errorMessage: string;
  retryCount: number;
  status: FailedEventStatusDto;
  lastAttemptAtUtc: string;
  createdAtUtc: string;
}

export interface GatewayQueueItemDto {
  queueId: string;
  deviceCode: string;
  batchId: string;
  attemptCount: number;
  status: 'PENDING' | 'DEAD_LETTER';
  nextRetryAtUtc: string;
  lastError: string | null;
  eventCount: number;
  createdAtUtc: string;
}

export interface GatewayQueueSummaryDto {
  reachable: boolean;
  pendingCount: number;
  deadLetterCount: number;
  hardwareProbeMode: string;
  items: GatewayQueueItemDto[];
}

export interface DeviceDashboardPayload {
  kpis: DashboardKpiItem[];
  summary: {
    totalDevices: number;
    onlineDevices: number;
    offlineDevices: number;
    pendingPhysicalTestDevices: number;
    totalImportedLogs: number;
    gatewayPendingQueueCount: number;
    failedRecordsCount: number;
    unmappedUsersCount: number;
    quarantinedEventsCount: number;
    clockDriftAlertsCount: number;
  };
  charts: {
    byHealthStatus: Array<{ status: DeviceHealthStatusDto; value: number }>;
    syncTrend: Array<{
      date: string;
      inserted: number;
      duplicate: number;
      quarantined: number;
      failed: number;
    }>;
  };
  devices: BiometricDeviceDto[];
  syncJobs: DeviceSyncJobDto[];
  quarantineEvents: AttendanceQuarantineEventDto[];
  failedEvents: DeviceFailedEventDto[];
  mappings: DeviceUserMappingDto[];
  gatewayQueue: GatewayQueueSummaryDto;
  departments: DepartmentDto[];
}

export interface IngestAttendanceEventItemDto {
  externalEventId: string;
  deviceUserId: string;
  deviceUserNameRaw?: string | null;
  punchTimeUtc?: string;
  punchTimeLocal?: string;
  rawDeviceTimestamp: string;
  verifyMode: AttendanceVerifyModeDto;
  inOutState: AttendanceInOutStateDto;
  isDelayedRecord?: boolean;
}

export interface IngestAttendanceEventsPayloadDto {
  deviceCode: string;
  batchId: string;
  adapterType: DeviceConnectionModeDto;
  triggerType: DeviceSyncTriggerDto;
  deviceClockUtc?: string | null;
  cursorFromUtc?: string | null;
  cursorToUtc?: string | null;
  queuePendingCount?: number;
  runDailyReconcile?: boolean;
  events: IngestAttendanceEventItemDto[];
}

export interface IngestAttendanceEventsResultDto {
  syncJobId: string;
  deviceId: string;
  deviceCode: string;
  batchId: string;
  status: DeviceSyncStatusDto;
  fetchedCount: number;
  insertedCount: number;
  duplicateCount: number;
  quarantinedCount: number;
  failedCount: number;
  clockDriftSec: number;
  driftAlertTriggered: boolean;
  reconciledDailyCount: number;
}

export interface GatewayDeviceRuntimeConfigDto {
  deviceId: string;
  deviceCode: string;
  manufacturer: string;
  model: DeviceModelDto;
  connectionMode: DeviceConnectionModeDto;
  endpointHost: string | null;
  endpointPort: number | null;
  commKey: string | null;
  tlsRequired: boolean;
  timezone: string;
  pollingIntervalSec: number;
  reconciliationIntervalSec: number;
  reconciliationWindowMinutes: number;
  clockDriftThresholdSec: number;
  firmwareVersion: string | null;
  sdkVersion: string | null;
  readOnlyCommandsVerified: boolean;
  isRealHardwareAuthorized: boolean;
  hardwareCompatibilityStatus: HardwareCompatibilityStatusDto;
  isActive: boolean;
  lastSyncCursorUtc: string | null;
  credentialKeyId: string;
  apiKey: string;
  hmacSecret: string;
}

// Phase 09: Shared Digital Approval Engine (M07)
export type ApprovalRequestTypeDto =
  | 'ATTENDANCE_CORRECTION'
  | 'LEAVE_REQUEST'
  | 'DOCUMENT_APPROVAL'
  | 'ASSET_TRANSFER'
  | 'VEHICLE_BOOKING'
  | 'INTERNAL_REQUEST';

export type WorkflowStepExecutionModeDto = 'SEQUENTIAL' | 'PARALLEL_ALL' | 'PARALLEL_ANY';
export type WorkflowApproverTypeDto =
  'DIRECT_MANAGER' | 'DEPARTMENT_HEAD' | 'ROLE' | 'NAMED_USER' | 'REQUESTER_DEPARTMENT_ROLE';
export type WorkflowInstanceStatusDto =
  'PENDING' | 'IN_REVIEW' | 'RETURNED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type WorkflowTaskStatusDto =
  'PENDING' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'CANCELLED' | 'SKIPPED';
export type ApprovalActionTypeDto =
  | 'SUBMITTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'RETURNED_FOR_CORRECTION'
  | 'RESUBMITTED'
  | 'CANCELLED'
  | 'DELEGATED'
  | 'ESCALATED'
  | 'REMINDER_SENT'
  | 'SKIPPED';

export type WorkflowConditionOperatorDto =
  'EQ' | 'NEQ' | 'GT' | 'GTE' | 'LT' | 'LTE' | 'IN' | 'EXISTS';

export interface WorkflowStepConditionDto {
  field: string;
  op: WorkflowConditionOperatorDto;
  value?: string | number | boolean | Array<string | number | boolean>;
}

export interface WorkflowStepDto {
  id: string;
  stageOrder: number;
  stepOrder: number;
  stageKey: string;
  executionMode: WorkflowStepExecutionModeDto;
  nameLo: string;
  nameEn: string;
  approverType: WorkflowApproverTypeDto;
  approverRoleId: string | null;
  approverRoleCode: string | null;
  approverUserId: string | null;
  approverUserNameLo: string | null;
  approverUserNameEn: string | null;
  departmentId: string | null;
  departmentCode: string | null;
  conditionJson: WorkflowStepConditionDto | null;
  slaHours: number;
  reminderHoursBeforeSla: number;
  escalationTargetType: WorkflowApproverTypeDto | null;
  escalationRoleId: string | null;
  escalationRoleCode: string | null;
  escalationUserId: string | null;
  allowDelegation: boolean;
  requireCommentOnApprove: boolean;
}

export interface WorkflowVersionDto {
  id: string;
  definitionId: string;
  versionNumber: number;
  isPublished: boolean;
  changeSummary: string | null;
  publishedAtUtc: string | null;
  steps: WorkflowStepDto[];
}

export interface WorkflowDefinitionDto {
  id: string;
  code: string;
  requestType: ApprovalRequestTypeDto;
  moduleCode: ModuleCode;
  nameLo: string;
  nameEn: string;
  descriptionLo: string | null;
  descriptionEn: string | null;
  allowSelfApproval: boolean;
  isSystem: boolean;
  isActive: boolean;
  activeVersionId: string | null;
  activeVersionNumber: number;
  versions: WorkflowVersionDto[];
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface WorkflowInstanceTaskDto {
  id: string;
  instanceId: string;
  workflowStepId: string;
  submissionRound: number;
  stageOrder: number;
  stepOrder: number;
  executionMode: WorkflowStepExecutionModeDto;
  stepNameLo: string;
  stepNameEn: string;
  assignedApproverUserId: string | null;
  assignedApproverNameLo: string | null;
  assignedApproverNameEn: string | null;
  assignedRoleId: string | null;
  assignedRoleCode: string | null;
  assignedDepartmentId: string | null;
  escalatedToUserId: string | null;
  status: WorkflowTaskStatusDto;
  dueAtUtc: string | null;
  isOverdue: boolean;
  escalatedAtUtc: string | null;
  completedByNameLo: string | null;
  completedByNameEn: string | null;
  completedAtUtc: string | null;
  canActAsCaller: boolean;
  viaDelegationId: string | null;
  viaDelegatorNameLo: string | null;
  viaDelegatorNameEn: string | null;
}

export interface ApprovalActionDto {
  id: string;
  instanceId: string;
  taskId: string | null;
  workflowStepId: string | null;
  submissionRound: number;
  stageOrder: number;
  stepNameLo: string;
  stepNameEn: string;
  actionType: ApprovalActionTypeDto;
  actorUserId: string | null;
  actorNameLo: string | null;
  actorNameEn: string | null;
  assignedApproverUserId: string | null;
  delegatedFromUserId: string | null;
  delegatedFromNameLo: string | null;
  delegatedFromNameEn: string | null;
  delegationId: string | null;
  comment: string | null;
  attachments: FileObjectDto[];
  isLegallyBindingESignature: boolean;
  nonLegalNoticeCode: string;
  actedAtUtc: string;
}

export interface WorkflowInstanceDto {
  id: string;
  instanceCode: string;
  definitionId: string;
  definitionCode: string;
  workflowVersionId: string;
  versionNumber: number;
  requestType: ApprovalRequestTypeDto;
  moduleCode: ModuleCode;
  subjectType: string;
  subjectId: string;
  subjectCode: string;
  titleLo: string;
  titleEn: string;
  summaryLo: string | null;
  summaryEn: string | null;
  departmentId: string | null;
  departmentCode: string | null;
  departmentNameLo: string | null;
  departmentNameEn: string | null;
  requesterUserId: string;
  requesterNameLo: string;
  requesterNameEn: string;
  requesterEmployeeId: string | null;
  status: WorkflowInstanceStatusDto;
  currentStageOrder: number;
  submissionRound: number;
  dueAtUtc: string | null;
  isOverdue: boolean;
  submittedAtUtc: string;
  completedAtUtc: string | null;
  processingHours: number | null;
  allowSelfApproval: boolean;
  isLegallyBindingESignature: boolean;
  currentTasks: WorkflowInstanceTaskDto[];
  canCallerAct: boolean;
  canCallerResubmit: boolean;
  canCallerCancel: boolean;
  attachments: FileObjectDto[];
}

export interface WorkflowInstanceDetailDto extends WorkflowInstanceDto {
  contextJson: Record<string, unknown> | null;
  versionSteps: WorkflowStepDto[];
  allTasks: WorkflowInstanceTaskDto[];
  actions: ApprovalActionDto[];
  signatureDisclaimerLo: string;
  signatureDisclaimerEn: string;
}

export interface DelegationDto {
  id: string;
  delegatorUserId: string;
  delegatorNameLo: string;
  delegatorNameEn: string;
  delegateUserId: string;
  delegateNameLo: string;
  delegateNameEn: string;
  requestType: ApprovalRequestTypeDto | null;
  departmentId: string | null;
  departmentCode: string | null;
  reason: string;
  validFromUtc: string;
  validToUtc: string;
  isActive: boolean;
  isCurrentlyEffective: boolean;
  revokedAtUtc: string | null;
  createdAtUtc: string;
}

export interface ApprovalDashboardPayload {
  kpis: DashboardKpiItem[];
  summary: {
    myPendingCount: number;
    mySubmittedCount: number;
    overdueCount: number;
    avgProcessingHours: number;
    totalInstancesCount: number;
    approvedCount: number;
    rejectedOrReturnedCount: number;
    activeDelegationsCount: number;
  };
  charts: {
    volumeByModule: Array<{
      requestType: ApprovalRequestTypeDto;
      moduleCode: ModuleCode;
      total: number;
      pending: number;
      approved: number;
      rejectedOrReturned: number;
    }>;
    statusBreakdown: Array<{ status: WorkflowInstanceStatusDto; value: number }>;
    bottlenecks: Array<{
      stageKey: string;
      stepNameLo: string;
      stepNameEn: string;
      pendingCount: number;
      overdueCount: number;
      avgWaitHours: number;
    }>;
    processingTrend: Array<{
      date: string;
      submitted: number;
      completed: number;
      avgHours: number;
    }>;
  };
  myPendingInbox: WorkflowInstanceDto[];
  mySubmittedRequests: WorkflowInstanceDto[];
  overdueInstances: WorkflowInstanceDto[];
  allInstances: {
    items: WorkflowInstanceDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  definitions: WorkflowDefinitionDto[];
  delegations: DelegationDto[];
  departments: DepartmentDto[];
  roles: Array<{ id: string; code: string; nameLo: string; nameEn: string }>;
  usersForSelect: Array<{
    id: string;
    displayNameLo: string;
    displayNameEn: string;
    username: string;
  }>;
  nonLegalSignatureNotice: {
    isLegallyBindingESignature: false;
    noticeLo: string;
    noticeEn: string;
  };
}

// Phase 10: Document Management System (M05)
export type DocumentDirectionDto = 'INCOMING' | 'OUTGOING' | 'INTERNAL_MEMO';
export type DocumentConfidentialityDto =
  'PUBLIC' | 'INTERNAL' | 'DEPARTMENT_RESTRICTED' | 'CONFIDENTIAL' | 'SECRET';
export type DocumentStatusDto =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'REVIEWING'
  | 'APPROVED'
  | 'DISPATCHED'
  | 'RETURNED'
  | 'REJECTED'
  | 'ARCHIVED';
export type MalwareScanStatusDto = 'PENDING' | 'CLEAN' | 'INFECTED' | 'REJECTED';
export type DocumentRoutingDirectiveDto =
  'FOR_ACTION' | 'FOR_REVIEW' | 'FOR_INFORMATION' | 'FOR_SIGNATURE' | 'FOR_ARCHIVE';
export type DocumentAccessTypeDto =
  'VIEW_METADATA' | 'PREVIEW_PDF' | 'DOWNLOAD' | 'VERIFY_QR' | 'ROUTED' | 'ACKNOWLEDGED' | 'EXPORT';

export interface DocumentCategoryDto {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
  defaultConfidentiality: DocumentConfidentialityDto;
  retentionYears: number;
  isActive: boolean;
}

export interface DocumentRegistryDto {
  id: string;
  code: string;
  direction: DocumentDirectionDto;
  nameLo: string;
  nameEn: string;
  prefixPattern: string;
  fiscalYear: number;
  padLength: number;
  nextSeq: number;
  departmentId: string | null;
  departmentCode: string | null;
  isActive: boolean;
}

export interface DocumentVersionDto {
  id: string;
  versionNo: number;
  fileObjectId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string | null;
  changeNote: string | null;
  malwareScanStatus: MalwareScanStatusDto;
  malwareScannerEngine: string | null;
  malwareScanDetail: string | null;
  malwareScanAtUtc: string | null;
  createdByNameLo: string;
  createdByNameEn: string;
  createdAtUtc: string;
}

export interface DocumentAttachmentDto {
  id: string;
  fileObjectId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  label: string;
  malwareScanStatus: MalwareScanStatusDto;
  createdAtUtc: string;
}

export interface DocumentRecipientDto {
  id: string;
  recipientDepartmentId: string | null;
  recipientDepartmentCode: string | null;
  recipientDepartmentNameLo: string | null;
  recipientDepartmentNameEn: string | null;
  recipientUserId: string | null;
  recipientNameLo: string | null;
  recipientNameEn: string | null;
  isRead: boolean;
  readAtUtc: string | null;
  isAcknowledged: boolean;
  acknowledgedAtUtc: string | null;
  acknowledgmentNote: string | null;
}

export interface DocumentRoutingDto {
  id: string;
  stepNo: number;
  fromUserNameLo: string;
  fromUserNameEn: string;
  fromDepartmentCode: string | null;
  toDepartmentCode: string | null;
  toEmployeeNameLo: string | null;
  toEmployeeNameEn: string | null;
  directive: DocumentRoutingDirectiveDto;
  note: string | null;
  dueAtUtc: string | null;
  status: string;
  createdAtUtc: string;
}

export interface DocumentAccessLogDto {
  id: string;
  userId: string | null;
  userNameLo: string | null;
  userNameEn: string | null;
  accessType: DocumentAccessTypeDto;
  granted: boolean;
  reason: string | null;
  accessedAtUtc: string;
}

export interface DocumentRowDto {
  id: string;
  registryNumber: string;
  direction: DocumentDirectionDto;
  categoryId: string;
  categoryCode: string;
  categoryNameLo: string;
  categoryNameEn: string;
  confidentiality: DocumentConfidentialityDto;
  titleLo: string;
  titleEn: string;
  summaryLo: string | null;
  summaryEn: string | null;
  externalRefNumber: string | null;
  externalParty: string | null;
  documentDate: string;
  dueAtUtc: string | null;
  isOverdue: boolean;
  ownerDepartmentId: string;
  ownerDepartmentCode: string;
  ownerDepartmentNameLo: string;
  ownerDepartmentNameEn: string;
  createdByUserId: string;
  createdByNameLo: string;
  createdByNameEn: string;
  workflowInstanceId: string | null;
  currentVersionNo: number;
  primaryMimeType: string | null;
  status: DocumentStatusDto;
  malwareScanStatus: MalwareScanStatusDto;
  processingHours: number | null;
  recipientCount: number;
  acknowledgedCount: number;
  createdAtUtc: string;
}

export interface DocumentDetailDto extends DocumentRowDto {
  archiveCode: string | null;
  retentionUntil: string | null;
  physicalLocation: string | null;
  metadataKeywords: string | null;
  submittedAtUtc: string | null;
  approvedAtUtc: string | null;
  dispatchedAtUtc: string | null;
  archivedAtUtc: string | null;
  versions: DocumentVersionDto[];
  attachments: DocumentAttachmentDto[];
  routings: DocumentRoutingDto[];
  recipients: DocumentRecipientDto[];
  accessLogs: DocumentAccessLogDto[];
  canCallerEdit: boolean;
  canCallerSubmit: boolean;
  canCallerDispatch: boolean;
  canCallerArchive: boolean;
  canCallerDownload: boolean;
  canCallerGenerateQr: boolean;
}

export interface DocumentQrTokenIssueDto {
  tokenId: string;
  documentId: string;
  registryNumber: string;
  token: string;
  tokenPrefix: string;
  expiresAtUtc: string;
  verifyRoute: string;
  qrSvgDataUrl: string;
}

export interface DocumentQrVerifyResultDto {
  valid: boolean;
  documentId: string;
  registryNumber: string;
  direction: DocumentDirectionDto;
  status: DocumentStatusDto;
  confidentiality: DocumentConfidentialityDto;
  titleLo: string;
  titleEn: string;
  ownerDepartmentCode: string;
  documentDate: string;
  verifyCount: number;
  verifiedAtUtc: string;
  expiresAtUtc: string;
}

export interface DocumentDashboardPayload {
  kpis: DashboardKpiItem[];
  summary: {
    totalDocumentsCount: number;
    incomingCount: number;
    outgoingCount: number;
    internalMemoCount: number;
    pendingReviewCount: number;
    approvedCount: number;
    dispatchedCount: number;
    overdueCount: number;
    archivedCount: number;
    avgProcessingHours: number;
  };
  charts: {
    volumeByMonth: Array<{
      month: string;
      incoming: number;
      outgoing: number;
      internalMemo: number;
    }>;
    byCategory: Array<{
      categoryCode: string;
      nameLo: string;
      nameEn: string;
      value: number;
    }>;
    byDepartment: Array<{
      departmentId: string;
      code: string;
      nameLo: string;
      nameEn: string;
      value: number;
      overdue: number;
    }>;
    processingTimeByCategory: Array<{
      categoryCode: string;
      nameLo: string;
      nameEn: string;
      avgHours: number;
    }>;
  };
  table: {
    items: DocumentRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  categories: DocumentCategoryDto[];
  registries: DocumentRegistryDto[];
  departments: DepartmentDto[];
  employeesForRouting: Array<{
    id: string;
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    departmentId: string;
    departmentCode: string;
  }>;
}

// ============================================================
// Phase 11: Task & Project Management (M06)
// ============================================================

export type ProjectStatusDto = 'PLANNING' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CANCELLED';
export type ProjectMemberRoleDto = 'LEAD' | 'MEMBER' | 'VIEWER';
export type TaskPriorityDto = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type TaskStatusCategoryDto = 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'COMPLETED';
export type TaskDependencyTypeDto = 'FINISH_TO_START' | 'START_TO_START' | 'FINISH_TO_FINISH';
export type TaskRecurrenceRuleDto = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type TaskActivityActionDto =
  | 'CREATED'
  | 'UPDATED'
  | 'STATUS_CHANGED'
  | 'PROGRESS_CHANGED'
  | 'ASSIGNED'
  | 'UNASSIGNED'
  | 'SUBTASK_ADDED'
  | 'SUBTASK_TOGGLED'
  | 'DEPENDENCY_ADDED'
  | 'DEPENDENCY_REMOVED'
  | 'COMMENTED'
  | 'ATTACHMENT_ADDED'
  | 'RECURRENCE_SPAWNED'
  | 'OVERDUE_NOTIFIED';

export interface TaskStatusConfigDto {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
  category: TaskStatusCategoryDto;
  colorHex: string;
  sortOrder: number;
  isDefault: boolean;
  isSystem: boolean;
  isActive: boolean;
}

export interface ProjectMemberDto {
  id: string;
  employeeId: string;
  userId: string | null;
  employeeCode: string;
  fullNameLo: string;
  fullNameEn: string;
  departmentCode: string;
  role: ProjectMemberRoleDto;
  createdAtUtc: string;
}

export interface ProjectRowDto {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
  descriptionLo: string | null;
  descriptionEn: string | null;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  ownerUserId: string;
  ownerNameLo: string;
  ownerNameEn: string;
  status: ProjectStatusDto;
  startDate: string;
  targetDate: string | null;
  isRestricted: boolean;
  memberCount: number;
  totalTasks: number;
  completedTasks: number;
  overdueTasks: number;
  progressPct: number;
  members: ProjectMemberDto[];
  createdAtUtc: string;
}

export interface TaskAssigneeDto {
  employeeId: string;
  userId: string | null;
  employeeCode: string;
  fullNameLo: string;
  fullNameEn: string;
  departmentCode: string;
  isLead: boolean;
  assignedAtUtc: string;
}

export interface TaskSubtaskDto {
  id: string;
  taskId: string;
  titleLo: string;
  titleEn: string;
  isCompleted: boolean;
  assigneeEmployeeId: string | null;
  assigneeNameLo: string | null;
  assigneeNameEn: string | null;
  completedByUserId: string | null;
  completedAtUtc: string | null;
  sortOrder: number;
}

export interface TaskDependencyLinkDto {
  id: string;
  taskId: string;
  dependsOnTaskId: string;
  relatedTaskId: string;
  relatedTaskCode: string;
  relatedTitleLo: string;
  relatedTitleEn: string;
  relatedStatusCode: string;
  relatedStatusCategory: TaskStatusCategoryDto;
  dependencyType: TaskDependencyTypeDto;
  createdAtUtc: string;
}

export interface TaskCommentDto {
  id: string;
  taskId: string;
  authorUserId: string;
  authorNameLo: string;
  authorNameEn: string;
  body: string;
  createdAtUtc: string;
}

export interface TaskAttachmentDto {
  id: string;
  taskId: string;
  fileObjectId: string;
  label: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByUserId: string;
  uploadedByNameLo: string;
  uploadedByNameEn: string;
  createdAtUtc: string;
}

export interface TaskActivityDto {
  id: string;
  taskId: string;
  actorUserId: string | null;
  actorNameLo: string | null;
  actorNameEn: string | null;
  actionType: TaskActivityActionDto;
  fieldName: string | null;
  oldValue: string | null;
  newValue: string | null;
  summaryLo: string;
  summaryEn: string;
  createdAtUtc: string;
}

export interface TaskRowDto {
  id: string;
  taskCode: string;
  projectId: string | null;
  projectCode: string | null;
  projectNameLo: string | null;
  projectNameEn: string | null;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  linkedDocumentId: string | null;
  statusId: string;
  statusCode: string;
  statusNameLo: string;
  statusNameEn: string;
  statusCategory: TaskStatusCategoryDto;
  statusColorHex: string;
  titleLo: string;
  titleEn: string;
  descriptionLo: string | null;
  descriptionEn: string | null;
  priority: TaskPriorityDto;
  progressPct: number;
  startAtUtc: string;
  dueAtUtc: string | null;
  dueDateLocal: string | null;
  completedAtUtc: string | null;
  isOverdue: boolean;
  createdByUserId: string;
  createdByNameLo: string;
  createdByNameEn: string;
  recurrenceRule: TaskRecurrenceRuleDto;
  recurrenceInterval: number;
  recurrenceEndDate: string | null;
  parentRecurringTaskId: string | null;
  sortOrder: number;
  assignees: TaskAssigneeDto[];
  subtasksTotal: number;
  subtasksCompleted: number;
  blockedByCount: number;
  blocksCount: number;
  commentCount: number;
  attachmentCount: number;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface TaskDetailDto extends TaskRowDto {
  subtasks: TaskSubtaskDto[];
  dependencies: TaskDependencyLinkDto[];
  dependents: TaskDependencyLinkDto[];
  comments: TaskCommentDto[];
  attachments: TaskAttachmentDto[];
  activities: TaskActivityDto[];
  canCallerEdit: boolean;
  canCallerAssign: boolean;
  canCallerDelete: boolean;
}

export interface TaskDashboardPayload {
  kpis: DashboardKpiItem[];
  summary: {
    totalTasks: number;
    todoCount: number;
    inProgressCount: number;
    inReviewCount: number;
    completedCount: number;
    overdueCount: number;
    completionRatePercent: number;
  };
  charts: {
    statusBreakdown: Array<{
      category: TaskStatusCategoryDto;
      statusId: string;
      statusCode: string;
      nameLo: string;
      nameEn: string;
      colorHex: string;
      value: number;
    }>;
    departmentWorkload: Array<{
      departmentId: string;
      code: string;
      nameLo: string;
      nameEn: string;
      todo: number;
      inProgress: number;
      inReview: number;
      completed: number;
      overdue: number;
      total: number;
    }>;
    completionTrend: Array<{
      date: string;
      created: number;
      completed: number;
    }>;
    employeeWorkload: Array<{
      employeeId: string;
      employeeCode: string;
      fullNameLo: string;
      fullNameEn: string;
      departmentCode: string;
      activeCount: number;
      overdueCount: number;
      completedCount: number;
    }>;
  };
  canViewEmployeeWorkload: boolean;
  upcomingDeadlines: TaskRowDto[];
  projects: ProjectRowDto[];
  statuses: TaskStatusConfigDto[];
  tasks: TaskRowDto[];
  table: {
    items: TaskRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  departments: DepartmentDto[];
  employeesForAssignment: Array<{
    id: string;
    userId: string | null;
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    departmentId: string;
    departmentCode: string;
  }>;
}

// ============================================================================
// Phase 14: Meeting and Room Booking (M10) Types
// ============================================================================

export type MeetingBookingStatusDto =
  'PENDING_APPROVAL' | 'CONFIRMED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED' | 'REJECTED';

export type MeetingModeDto = 'IN_PERSON' | 'HYBRID' | 'VIRTUAL';
export type MeetingRecurrenceRuleDto = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type MeetingRecurrenceScopeDto = 'THIS_ONLY' | 'THIS_AND_FOLLOWING' | 'ALL';
export type MeetingAttendeeRoleDto = 'ORGANIZER' | 'REQUIRED' | 'OPTIONAL';
export type MeetingRsvpStatusDto = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'TENTATIVE';
export type MeetingMinutesStatusDto = 'DRAFT' | 'PUBLISHED';

export interface MeetingRoomDto {
  id: string;
  roomCode: string;
  nameLo: string;
  nameEn: string;
  locationLo: string;
  locationEn: string;
  floor: string | null;
  capacity: number;
  equipment: string[];
  descriptionLo: string | null;
  descriptionEn: string | null;
  requiresApproval: boolean;
  isActive: boolean;
  isAvailableNow: boolean;
  currentBookingCode: string | null;
  nextBookingStartUtc: string | null;
}

export interface MeetingAgendaItemDto {
  sortOrder: number;
  titleLo: string;
  titleEn: string;
  durationMinutes: number;
  presenterEmployeeId: string | null;
  presenterNameLo?: string | null;
  presenterNameEn?: string | null;
  notes: string | null;
}

export interface MeetingAttendeeDto {
  id: string;
  employeeId: string;
  userId: string | null;
  employeeCode: string;
  fullNameLo: string;
  fullNameEn: string;
  departmentCode: string;
  role: MeetingAttendeeRoleDto;
  rsvpStatus: MeetingRsvpStatusDto;
  rsvpNote: string | null;
  rsvpRespondedAtUtc: string | null;
  attended: boolean | null;
  attendanceMarkedAtUtc: string | null;
}

export interface MeetingMinutesDto {
  id: string;
  summaryLo: string | null;
  summaryEn: string | null;
  decisions: string[];
  status: MeetingMinutesStatusDto;
  publishedAtUtc: string | null;
  publishedByNameLo: string | null;
  publishedByNameEn: string | null;
  updatedAtUtc: string;
}

export interface MeetingAttachmentDto {
  id: string;
  fileObjectId: string;
  label: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByNameLo: string;
  uploadedByNameEn: string;
  createdAtUtc: string;
}

export interface MeetingActionItemDto {
  id: string;
  meetingId: string;
  bookingCode: string;
  meetingTitleLo: string;
  meetingTitleEn: string;
  titleLo: string;
  titleEn: string;
  descriptionLo: string | null;
  descriptionEn: string | null;
  assigneeEmployeeId: string | null;
  assigneeNameLo: string | null;
  assigneeNameEn: string | null;
  dueDate: string | null;
  priority: TaskPriorityDto;
  linkedTaskId: string | null;
  linkedTaskCode: string | null;
  linkedTaskStatusCode: string | null;
  linkedTaskStatusCategory: TaskStatusCategoryDto | null;
  linkedTaskProgressPct: number | null;
  isCompleted: boolean;
  createdAtUtc: string;
}

export interface RoomBookingRowDto {
  id: string;
  meetingId: string;
  bookingCode: string;
  roomId: string;
  roomCode: string;
  roomNameLo: string;
  roomNameEn: string;
  roomCapacity: number;
  seriesId: string | null;
  seriesCode: string | null;
  recurrenceRule: MeetingRecurrenceRuleDto;
  occurrenceIndex: number;
  occurrenceDateLocal: string;
  isExceptionOverride: boolean;
  rescheduledFromStartUtc: string | null;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  organizerUserId: string;
  organizerEmployeeId: string | null;
  organizerNameLo: string;
  organizerNameEn: string;
  titleLo: string;
  titleEn: string;
  meetingMode: MeetingModeDto;
  videoLink: string | null;
  startAtUtc: string;
  endAtUtc: string;
  startTimeLocal: string;
  endTimeLocal: string;
  expectedAttendees: number;
  attendeeCount: number;
  acceptedCount: number;
  declinedCount: number;
  myRsvpStatus: MeetingRsvpStatusDto | null;
  status: MeetingBookingStatusDto;
  workflowInstanceId: string | null;
  minutesStatus: MeetingMinutesStatusDto | null;
  actionItemsCount: number;
  pendingActionItemsCount: number;
  cancellationReason: string | null;
  cancelledAtUtc: string | null;
  createdAtUtc: string;
}

export interface MeetingDetailDto extends RoomBookingRowDto {
  roomLocationLo: string;
  roomLocationEn: string;
  roomEquipment: string[];
  chairpersonEmployeeId: string | null;
  chairpersonNameLo: string | null;
  chairpersonNameEn: string | null;
  agendaMarkdown: string | null;
  agendaItems: MeetingAgendaItemDto[];
  attendees: MeetingAttendeeDto[];
  minutes: MeetingMinutesDto | null;
  attachments: MeetingAttachmentDto[];
  actionItems: MeetingActionItemDto[];
  seriesOccurrences: Array<{
    bookingId: string;
    meetingId: string;
    bookingCode: string;
    occurrenceIndex: number;
    occurrenceDateLocal: string;
    startTimeLocal: string;
    endTimeLocal: string;
    status: MeetingBookingStatusDto;
    isExceptionOverride: boolean;
  }>;
  canEdit: boolean;
  canCancel: boolean;
  canRespondRsvp: boolean;
  canPublishMinutes: boolean;
  canCreateActionItems: boolean;
}

export interface RoomAvailabilitySlotDto {
  bookingId: string;
  meetingId: string | null;
  bookingCode: string;
  roomId: string;
  roomCode: string;
  occurrenceDateLocal: string;
  startAtUtc: string;
  endAtUtc: string;
  startTimeLocal: string;
  endTimeLocal: string;
  status: MeetingBookingStatusDto;
  titleLo: string;
  titleEn: string;
  departmentCode: string;
  isRedacted: boolean;
}

export interface MeetingDashboardPayload {
  kpis: Array<{
    key:
      | 'today-meetings'
      | 'upcoming-meetings'
      | 'available-rooms'
      | 'room-utilization-rate'
      | 'pending-action-items';
    labelKey: string;
    value: number;
    unit: 'count' | 'percent';
    subValue?: number;
  }>;
  summary: {
    todayMeetings: number;
    upcomingMeetings: number;
    availableRooms: number;
    totalRooms: number;
    roomUtilizationRate: number;
    pendingActionItems: number;
    totalBookingsInRange: number;
  };
  charts: {
    meetingsByDepartment: Array<{
      departmentId: string;
      code: string;
      nameLo: string;
      nameEn: string;
      value: number;
    }>;
    weeklyTrend: Array<{
      bucket: string;
      meetings: number;
      hoursBooked: number;
    }>;
    monthlyTrend: Array<{
      bucket: string;
      meetings: number;
      hoursBooked: number;
    }>;
    utilizationByRoom: Array<{
      roomId: string;
      roomCode: string;
      nameLo: string;
      nameEn: string;
      utilizationRate: number;
      meetingsCount: number;
    }>;
  };
  rooms: MeetingRoomDto[];
  calendarBookings: RoomBookingRowDto[];
  upcomingMeetingsList: RoomBookingRowDto[];
  pendingActionItemsList: MeetingActionItemDto[];
  table: {
    items: RoomBookingRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  departments: DepartmentDto[];
  employeesForPicker: Array<{
    id: string;
    userId: string | null;
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    departmentId: string;
    departmentCode: string;
  }>;
}

// ============================================================================
// Phase 16: Employee Self-Service Portal (M12) Types
// ============================================================================

export type EssProfileChangeFieldDto =
  | 'PERSONAL_PHONE'
  | 'WORK_PHONE'
  | 'ADDRESS_LO'
  | 'ADDRESS_EN'
  | 'DATE_OF_BIRTH'
  | 'NATIONAL_ID'
  | 'EMERGENCY_CONTACT'
  | 'HR_RECORD_CORRECTION';

export type EssProfileChangeStatusDto =
  'PENDING' | 'RETURNED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface EssProposedContactDto {
  contactName: string;
  relationshipLo: string;
  relationshipEn: string;
  phone: string;
  alternatePhone?: string | null;
  email?: string | null;
  address?: string | null;
  isEmergency?: boolean;
  isPrimary?: boolean;
}

export interface EssProfileChangeRequestDto {
  id: string;
  requestCode: string;
  employeeId: string;
  employeeCode: string;
  employeeNameLo: string;
  employeeNameEn: string;
  requesterUserId: string;
  departmentId: string;
  departmentCode: string;
  fieldType: EssProfileChangeFieldDto;
  currentValueMasked: string | null;
  proposedValueLo: string | null;
  proposedValueEn: string | null;
  hasSecretProposedValue: boolean;
  proposedContactJson: EssProposedContactDto | null;
  reason: string;
  attachmentFileId: string | null;
  attachmentFileName: string | null;
  workflowInstanceId: string | null;
  status: EssProfileChangeStatusDto;
  reviewNote: string | null;
  reviewedByNameLo: string | null;
  reviewedByNameEn: string | null;
  reviewedAtUtc: string | null;
  appliedAtUtc: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface UserPreferenceDto {
  userId: string;
  preferredLocale: Locale;
  preferredTheme: 'light' | 'dark';
  defaultEssTab: string | null;
  emailNotifications: boolean;
  inAppNotifications: boolean;
  updatedAtUtc: string | null;
}

export interface EssModuleReadinessDto {
  moduleCode: 'M04' | 'M08' | 'M09' | 'M11';
  moduleImplemented: boolean;
  pendingOpenQuestions: string[];
  statusCode: 'ACTIVE' | 'AWAITING_DOMAIN_PHASE';
}

export interface EssPendingRequestSummaryDto {
  id: string;
  requestCode: string;
  sourceModule: ModuleCode;
  requestCategory:
    'ATTENDANCE_CORRECTION' | 'PROFILE_CHANGE' | 'WORKFLOW' | 'ROOM_BOOKING' | 'VEHICLE_BOOKING';
  titleLo: string;
  titleEn: string;
  status: string;
  submittedAtUtc: string;
  route: string;
}

export interface EssActivityRowDto {
  id: string;
  sourceModule: ModuleCode;
  referenceCode: string;
  category: string;
  titleLo: string;
  titleEn: string;
  dateLocal: string;
  status: string;
  route: string;
}

export interface EssDashboardPayload {
  profileSummary: {
    employeeId: string;
    employeeCode: string;
    fullNameLo: string;
    fullNameEn: string;
    workEmail: string | null;
    workPhone: string | null;
    departmentCode: string;
    departmentNameLo: string;
    departmentNameEn: string;
    positionTitleLo: string | null;
    positionTitleEn: string | null;
    managerNameLo: string | null;
    managerNameEn: string | null;
    employmentStatus: EmploymentStatusDto;
    hireDate: string | null;
  } | null;
  todayAttendance: {
    dateLocal: string;
    status: AttendanceStatusDto | null;
    firstInLocal: string | null;
    lastOutLocal: string | null;
    firstInUtc: string | null;
    lastOutUtc: string | null;
    rawPunchCount: number;
    shiftCode: string | null;
    shiftNameLo: string | null;
    shiftNameEn: string | null;
    scheduledStartLocal: string | null;
    scheduledEndLocal: string | null;
    workedMinutes: number;
    lateMinutes: number;
  };
  monthlyAttendance: {
    monthLabel: string;
    scheduledDays: number;
    presentDays: number;
    lateDays: number;
    leaveDays: number;
    absentDays: number;
    holidayDays: number;
    businessTripDays: number;
    missingPunchDays: number;
    attendanceRatePct: number;
    totalWorkedMinutes: number;
    totalOvertimeMinutes: number;
    dailySeries: Array<{
      date: string;
      status: AttendanceStatusDto;
      workedHours: number;
      lateMinutes: number;
    }>;
    statusBreakdown: Array<{
      status: AttendanceStatusDto;
      count: number;
    }>;
  };
  kpis: {
    presentDaysMonth: number;
    lateDaysMonth: number;
    attendanceRatePct: number;
    pendingRequestsCount: number;
    openTasksCount: number;
    overdueTasksCount: number;
    upcomingMeetingsCount: number;
    unreadNotificationsCount: number;
  };
  leaveIntegration: {
    readiness: EssModuleReadinessDto;
    takenLeaveDaysInPeriod: number;
    recentLeaveDays: Array<{ dateLocal: string; notes: string | null }>;
    workflowLeaveRequests: WorkflowInstanceDto[];
    balances?: LeaveBalanceDto[];
    recentRequests?: LeaveRequestRowDto[];
  };
  assetsIntegration: {
    readiness: EssModuleReadinessDto;
    workflowAssetRequests: WorkflowInstanceDto[];
  };
  vehiclesIntegration: {
    readiness: EssModuleReadinessDto;
    workflowVehicleRequests: WorkflowInstanceDto[];
    activeBookings?: VehicleBookingRowDto[];
  };
  announcementsIntegration: {
    readiness: EssModuleReadinessDto;
    recentNotifications: NotificationDto[];
  };
  pendingRequests: {
    total: number;
    items: EssPendingRequestSummaryDto[];
  };
  assignedTasks: TaskRowDto[];
  upcomingMeetings: RoomBookingRowDto[];
  profileChangeRequests: EssProfileChangeRequestDto[];
  approvalsSummary: {
    authorized: boolean;
    pendingInboxCount: number;
    submittedCount: number;
    items: WorkflowInstanceDto[];
  };
  documentsSummary: {
    totalMyDocs: number;
    unreadRoutedCount: number;
    items: DocumentRowDto[];
  };
  activityTable: {
    items: EssActivityRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
}

export interface EssProfilePayload {
  employee: EmployeeDetailDto;
  changeRequests: EssProfileChangeRequestDto[];
  reviewQueueCount: number;
  canReviewRequests: boolean;
}

// ============================================================================
// Phase 17: Enterprise Master Dashboard (M01) DTO Contracts
// ============================================================================

export type MasterDashboardVariantDto = 'EXECUTIVE' | 'DEPT_HEAD' | 'HR' | 'IT_HEALTH' | 'PERSONAL';

export type MasterDatePresetDto =
  'TODAY' | 'THIS_WEEK' | 'THIS_MONTH' | 'THIS_QUARTER' | 'THIS_YEAR' | 'CUSTOM';

export type MasterModuleAvailabilityCode =
  'ACTIVE' | 'AWAITING_DOMAIN_PHASE' | 'PERMISSION_RESTRICTED';

export interface MasterModuleAvailabilityDto {
  moduleCode: ModuleCode;
  implemented: boolean;
  authorized: boolean;
  statusCode: MasterModuleAvailabilityCode;
  pendingOpenQuestions: string[];
}

export interface MasterPeriodComparisonDto {
  currentValue: number | null;
  previousValue: number | null;
  deltaValue: number | null;
  deltaPercent: number | null;
  trend: 'up' | 'down' | 'flat';
  previousPeriodFrom: string;
  previousPeriodTo: string;
}

export interface MasterKpiFormulaDto {
  key: 'attendance-rate' | 'task-completion-rate' | 'approval-avg-hours' | 'room-utilization-rate';
  formulaCode: string;
  numerator: number;
  denominator: number;
  resultPercent: number | null;
  resultValue: number | null;
  zeroDenominatorFallback: number;
}

export type MasterKpiKeyDto =
  | 'total-employees'
  | 'active-departments'
  | 'scheduled-employees'
  | 'checked-in-employees'
  | 'on-time-employees'
  | 'late-employees'
  | 'approved-leave'
  | 'evaluated-absences'
  | 'pending-approvals'
  | 'incoming-outgoing-docs'
  | 'open-completed-tasks'
  | 'overdue-tasks'
  | 'total-assigned-assets'
  | 'available-vehicles'
  | 'upcoming-meetings'
  | 'device-health';

export interface MasterKpiCardDto {
  key: MasterKpiKeyDto;
  moduleCode: ModuleCode;
  labelKey: string;
  value: number | null;
  secondaryValue?: number | null;
  secondaryLabelKey?: string;
  unit: 'count' | 'percent' | 'ratio';
  available: boolean;
  authorized: boolean;
  statusCode: MasterModuleAvailabilityCode;
  pendingOpenQuestions?: string[];
  comparison: MasterPeriodComparisonDto | null;
  formula: MasterKpiFormulaDto | null;
  drillDownRoute: string | null;
  crossFilterKey?: string;
  crossFilterValue?: string;
}

export interface MasterFeedRowDto {
  id: string;
  sourceModule: ModuleCode;
  category: string;
  referenceCode: string;
  titleLo: string;
  titleEn: string;
  departmentCode: string | null;
  dateLocal: string;
  status: string;
  severity: 'NORMAL' | 'WARNING' | 'CRITICAL';
  route: string;
}

export interface MasterSystemHealthDto {
  infrastructureStatus: 'ok' | 'degraded';
  checks: {
    database: { status: DependencyStatus; latencyMs?: number; detail?: string };
    redis: { status: DependencyStatus; latencyMs?: number; detail?: string };
    queue: { status: DependencyStatus; detail?: string };
    storage: { status: DependencyStatus; detail?: string };
  };
  identityAndSecurity: {
    authorized: boolean;
    totalActiveUsers: number | null;
    lockedUsers: number | null;
    mfaCoveragePercent: number | null;
    activeSessions: number | null;
    loginSuccess24h: number | null;
    loginFailed24h: number | null;
    highSeverityEventsInRange: number | null;
  };
  biometricDevices: {
    authorized: boolean;
    totalDevices: number;
    onlineOrStandbyDevices: number;
    degradedDevices: number;
    offlineDevices: number;
    quarantineUnmappedCount: number;
    failedOrRetryCount: number;
  };
}

export interface MasterQuickActionDto {
  id: string;
  route: string;
  labelKey: string;
  moduleCode: ModuleCode;
}

export interface MasterChartMetaDto {
  available: boolean;
  authorized: boolean;
  statusCode: MasterModuleAvailabilityCode;
  pendingOpenQuestions: string[];
}

export interface MasterDashboardPayload {
  activeVariant: MasterDashboardVariantDto;
  allowedVariants: MasterDashboardVariantDto[];
  appliedScope: DataScope;
  canExport: boolean;
  period: {
    preset: MasterDatePresetDto;
    from: string;
    to: string;
    previousFrom: string;
    previousTo: string;
  };
  departments: DepartmentDto[];
  moduleAvailability: Record<
    'M02' | 'M03' | 'M04' | 'M05' | 'M06' | 'M07' | 'M08' | 'M09' | 'M10' | 'M12' | 'M14' | 'M15',
    MasterModuleAvailabilityDto
  >;
  kpis: MasterKpiCardDto[];
  formulas: MasterKpiFormulaDto[];
  charts: {
    attendanceTrend: {
      meta: MasterChartMetaDto;
      attendanceRatePercent: number;
      previousAttendanceRatePercent: number;
      points: Array<{
        date: string;
        present: number;
        late: number;
        leaveOrTrip: number;
        absentOrMissing: number;
        scheduled: number;
        attendanceRatePct: number;
      }>;
    };
    attendanceDistribution: {
      meta: MasterChartMetaDto;
      buckets: Array<{ status: AttendanceStatusDto; count: number }>;
    };
    departmentAttendanceComparison: {
      meta: MasterChartMetaDto;
      rows: Array<{
        departmentId: string;
        code: string;
        nameLo: string;
        nameEn: string;
        employeeCount: number;
        present: number;
        late: number;
        leaveOrTrip: number;
        absentOrMissing: number;
        scheduled: number;
        attendanceRatePct: number;
      }>;
    };
    leaveDistribution: {
      meta: MasterChartMetaDto;
      fromAttendanceDaysCount: number;
      fromWorkflowRequestsCount: number;
      fromLeaveRequestsCount?: number;
      buckets: Array<{ key: string; labelLo: string; labelEn: string; count: number }>;
    };
    taskProgress: {
      meta: MasterChartMetaDto;
      summary: {
        total: number;
        todo: number;
        inProgress: number;
        inReview: number;
        completed: number;
        overdue: number;
        completionRatePct: number;
        previousCompletionRatePct: number;
      };
      buckets: Array<{ category: TaskStatusCategoryDto; value: number }>;
      trend: Array<{ date: string; created: number; completed: number }>;
    };
    documentProcessingTrend: {
      meta: MasterChartMetaDto;
      summary: {
        total: number;
        incoming: number;
        outgoing: number;
        internalMemo: number;
        pendingReview: number;
        approvedOrDispatched: number;
        overdue: number;
        avgProcessingHours: number;
      };
      trend: Array<{ bucket: string; incoming: number; outgoing: number; internalMemo: number }>;
    };
    approvalProcessingTime: {
      meta: MasterChartMetaDto;
      summary: {
        total: number;
        pending: number;
        overdue: number;
        approved: number;
        avgProcessingHours: number;
        previousAvgProcessingHours: number;
      };
      byModule: Array<{
        moduleCode: ModuleCode;
        requestType: ApprovalRequestTypeDto;
        total: number;
        pending: number;
        avgHours: number;
      }>;
    };
    assetDistribution: {
      meta: MasterChartMetaDto;
      workflowTransferCount: number;
      buckets: Array<{ key: string; labelLo: string; labelEn: string; count: number }>;
    };
    vehicleUtilization: {
      meta: MasterChartMetaDto;
      workflowBookingCount: number;
      overallUtilizationRatePct?: number;
      availableVehicles?: number;
      totalVehicles?: number;
      inUseVehicles?: number;
      maintenanceVehicles?: number;
      monthlyFuelLiters?: number;
      monthlyFuelCost?: number;
      monthlyMaintenanceCost?: number;
      buckets: Array<{ key: string; labelLo: string; labelEn: string; count: number }>;
    };
    meetingRoomUtilization: {
      meta: MasterChartMetaDto;
      overallUtilizationRatePct: number;
      previousUtilizationRatePct: number;
      availableRooms: number;
      totalRooms: number;
      upcomingMeetingsCount: number;
      rooms: Array<{
        roomId: string;
        roomCode: string;
        nameLo: string;
        nameEn: string;
        utilizationRatePct: number;
        meetingsCount: number;
      }>;
    };
  };
  systemHealth: MasterSystemHealthDto | null;
  personalSnapshot: {
    employeeCode: string | null;
    todayStatus: AttendanceStatusDto | null;
    firstInLocal: string | null;
    lastOutLocal: string | null;
    unreadNotificationsCount: number;
    myPendingApprovalsCount: number;
  } | null;
  quickActions: MasterQuickActionDto[];
  feedTable: {
    items: MasterFeedRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
}

// ============================================================================
// Phase 18: Reports and Analytics Center (M13) DTO Contracts
// ============================================================================

export type ReportFormatDto = 'XLSX' | 'PDF';
export type ReportJobStatusDto = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
export type ReportScheduleFrequencyDto = 'DAILY' | 'WEEKLY' | 'MONTHLY';

export interface ReportColumnDefDto {
  id: string;
  labelLo: string;
  labelEn: string;
  type: 'text' | 'number' | 'date' | 'status';
  requiredPermission?: string;
}

export interface ReportTemplateDto {
  id: string;
  code: string;
  moduleCode: ModuleCode;
  nameLo: string;
  nameEn: string;
  descriptionLo: string;
  descriptionEn: string;
  requiredPermission: string;
  secondaryPermission: string | null;
  authorized: boolean;
  isImplemented: boolean;
  pendingOpenQuestions: string[];
  availableColumns: ReportColumnDefDto[];
  permittedColumns: ReportColumnDefDto[];
  defaultColumns: string[];
  defaultSortBy: string;
  defaultSortDir: 'asc' | 'desc';
  defaultGroupBy: string | null;
  runCount: number;
  lastRunAtUtc: string | null;
}

export interface ReportGroupSummaryRowDto {
  groupKey: string;
  count: number;
  numericSums: Record<string, number>;
}

export interface ReportPreviewPayload {
  template: ReportTemplateDto;
  appliedScope: DataScope;
  filters: {
    from: string | null;
    to: string | null;
    departmentId: string | null;
    departmentCode: string | null;
    q: string | null;
    groupBy: string | null;
    sortBy: string;
    sortDir: 'asc' | 'desc';
  };
  columns: ReportColumnDefDto[];
  rows: Array<Record<string, string | number | boolean | null>>;
  totalRows: number;
  page: number;
  pageSize: number;
  totals: {
    rowCount: number;
    numericSums: Record<string, number>;
  };
  groupedSummary: ReportGroupSummaryRowDto[];
  availability: {
    implemented: boolean;
    statusCode: 'ACTIVE' | 'AWAITING_DOMAIN_PHASE';
    pendingOpenQuestions: string[];
  };
}

export interface ReportJobRowDto {
  id: string;
  jobCode: string;
  templateId: string;
  templateCode: string;
  templateNameLo: string;
  templateNameEn: string;
  moduleCode: ModuleCode;
  scheduleId: string | null;
  requestedByUserId: string;
  requestedByNameLo: string;
  requestedByNameEn: string;
  format: ReportFormatDto;
  locale: Locale;
  isBackground: boolean;
  status: ReportJobStatusDto;
  totalRows: number;
  fileObjectId: string | null;
  fileName: string | null;
  errorMessage: string | null;
  startedAtUtc: string | null;
  completedAtUtc: string | null;
  createdAtUtc: string;
  canDownload: boolean;
}

export interface ReportScheduleDto {
  id: string;
  scheduleCode: string;
  templateId: string;
  templateCode: string;
  templateNameLo: string;
  templateNameEn: string;
  ownerUserId: string;
  ownerNameLo: string;
  ownerNameEn: string;
  departmentScopeId: string | null;
  departmentCode: string | null;
  titleLo: string;
  titleEn: string;
  frequency: ReportScheduleFrequencyDto;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  timeLocal: string;
  format: ReportFormatDto;
  locale: Locale;
  groupBy: string | null;
  sortBy: string | null;
  sortDir: 'asc' | 'desc' | null;
  recipientUserIds: string[];
  isActive: boolean;
  lastRunAtUtc: string | null;
  nextRunAtUtc: string | null;
  createdAtUtc: string;
}

export interface ReportsDashboardPayload {
  appliedScope: DataScope;
  canExport: boolean;
  canSchedule: boolean;
  kpis: {
    availableReportsCount: number;
    recentHistoryCount: number;
    pendingJobsCount: number;
    failedExportsCount: number;
    totalGeneratedCount: number;
  };
  templates: ReportTemplateDto[];
  frequentlyUsedTemplates: Array<{
    code: string;
    nameLo: string;
    nameEn: string;
    moduleCode: ModuleCode;
    runCount: number;
  }>;
  formatBreakdown: Array<{ format: ReportFormatDto; count: number }>;
  recentJobs: ReportJobRowDto[];
  pendingJobs: ReportJobRowDto[];
  failedJobs: ReportJobRowDto[];
  jobsTable: {
    items: ReportJobRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  schedules: ReportScheduleDto[];
  departments: DepartmentDto[];
  recipientCandidates: Array<{
    userId: string;
    username: string;
    displayNameLo: string;
    displayNameEn: string;
    departmentId: string | null;
    departmentCode: string | null;
  }>;
}

// ============================================================================
// Phase 19: Security Hardening, Audit Activity, Integration Health & Backups
// ============================================================================

export type BackupTriggerTypeDto = 'SCHEDULED' | 'MANUAL' | 'RESTORE_DRILL';
export type BackupJobStatusDto = 'RUNNING' | 'COMPLETED' | 'FAILED' | 'VERIFIED';

export interface SecurityAuditActivityItemDto {
  id: string;
  occurredAtUtc: string;
  actorUsername: string | null;
  moduleCode: ModuleCode;
  action: string;
  entityType: string;
  entityId: string | null;
  correlationId: string | null;
}

export interface SecurityIntegrationHealthDto {
  databaseStatus: DependencyStatus;
  redisStatus: DependencyStatus;
  queueStatus: DependencyStatus;
  storageStatus: DependencyStatus;
  zktecoGatewayStatus: DependencyStatus;
  deviceSummary: {
    total: number;
    online: number;
    standby: number;
    degraded: number;
    offline: number;
  };
}

export interface BackupPolicyDto {
  id: string;
  policyCode: string;
  nameLo: string;
  nameEn: string;
  cronExpression: string;
  retentionDays: number;
  encryptionAlg: string;
  isEnabled: boolean;
  lastRunAtUtc: string | null;
  nextRunAtUtc: string | null;
}

export interface BackupJobDto {
  id: string;
  jobCode: string;
  triggerType: BackupTriggerTypeDto;
  status: BackupJobStatusDto;
  backupFileName: string | null;
  sizeBytes: number | null;
  checksumSha256: string | null;
  encryptionAlg: string;
  restoreVerified: boolean;
  restoreVerifiedAtUtc: string | null;
  restoredTablesCount: number | null;
  errorMessage: string | null;
  triggeredByUsername: string | null;
  startedAtUtc: string;
  completedAtUtc: string | null;
}

// ============================================================================
// Phase 20: Deployment, Maintenance Mode, Operations & UAT Readiness
// ============================================================================

export type DeploymentEnvDto = 'development' | 'staging' | 'production';
export type ApiRuntimeRoleDto = 'combined' | 'api' | 'worker';

export interface MaintenanceModeStateDto {
  enabled: boolean;
  noticeLo: string;
  noticeEn: string;
  scheduledStartAtUtc: string | null;
  estimatedEndAtUtc: string | null;
  updatedAtUtc: string | null;
  updatedByUsername: string | null;
}

export interface UpdateMaintenanceModeDto {
  enabled: boolean;
  noticeLo?: string;
  noticeEn?: string;
  scheduledStartAtUtc?: string | null;
  estimatedEndAtUtc?: string | null;
}

export interface AdminOperationsGateItemDto {
  key: string;
  labelLo: string;
  labelEn: string;
  passed: boolean;
  blocking: boolean;
  detailLo: string;
  detailEn: string;
}

export interface AdminOperationsStatusPayload {
  deploymentEnv: DeploymentEnvDto;
  runtimeRole: ApiRuntimeRoleDto;
  nodeEnv: string;
  demoMode: boolean;
  backupSchedulerEnabled: boolean;
  swaggerEnabled: boolean;
  storageDriver: 's3' | 'local-private';
  latestMigrationName: string | null;
  appliedMigrationsCount: number;
  maintenance: MaintenanceModeStateDto;
  dataHygiene: {
    activeEmployeesCount: number;
    departmentsCount: number;
    positionsCount: number;
    demoEmployeesCount: number;
    devUsersCount: number;
    activeDeviceMappingsCount: number;
    authorizedBiometricDevicesCount: number;
    openQuestionsCount: number;
  };
  infrastructure: {
    databaseStatus: DependencyStatus;
    redisStatus: DependencyStatus;
    storageStatus: DependencyStatus;
    zktecoGatewayStatus: DependencyStatus;
    queues: Array<{
      name: string;
      waiting: number;
      active: number;
      failed: number;
    }>;
  };
  backups: {
    policyCode: string | null;
    encryptionEnabled: boolean;
    retentionDays: number | null;
    lastBackupAtUtc: string | null;
    lastVerifiedRestoreAtUtc: string | null;
    lastVerifiedTablesCount: number | null;
  };
  productionReady: boolean;
  releaseGates: AdminOperationsGateItemDto[];
}

// ============================================================================
// Phase 13: Vehicle Management (M09)
// ============================================================================

export type VehicleTypeDto = 'SEDAN' | 'SUV' | 'PICKUP' | 'VAN' | 'MINIBUS' | 'TRUCK';
export type VehicleFuelTypeDto = 'GASOLINE' | 'DIESEL' | 'HYBRID' | 'ELECTRIC';
export type VehicleStatusDto = 'AVAILABLE' | 'IN_USE' | 'MAINTENANCE' | 'INACTIVE';
export type VehicleBookingStatusDto =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'RETURNED'
  | 'APPROVED'
  | 'DISPATCHED'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';
export type VehicleMaintenanceTypeDto =
  'ROUTINE_SERVICE' | 'REPAIR' | 'TIRE_BATTERY' | 'INSPECTION' | 'INSURANCE_RENEWAL' | 'OTHER';
export type VehicleMaintenanceStatusDto = 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

export interface VehicleDto {
  id: string;
  vehicleCode: string;
  plateNumber: string;
  make: string;
  model: string;
  year: number | null;
  colorLo: string | null;
  colorEn: string | null;
  vehicleType: VehicleTypeDto;
  fuelType: VehicleFuelTypeDto;
  capacitySeats: number;
  departmentId: string | null;
  departmentCode: string | null;
  departmentNameLo: string | null;
  departmentNameEn: string | null;
  odometerKm: number;
  registrationExpiryDate: string | null;
  insuranceExpiryDate: string | null;
  inspectionExpiryDate: string | null;
  nextMaintenanceDate: string | null;
  nextMaintenanceKm: number | null;
  status: VehicleStatusDto;
  gpsTrackingEnabled: boolean;
  notes: string | null;
  totalTripsCount?: number;
  utilizationRatePct?: number;
  createdAtUtc: string;
}

export interface DriverDto {
  id: string;
  driverCode: string;
  employeeId: string;
  employeeCode: string;
  fullNameLo: string;
  fullNameEn: string;
  departmentCode: string;
  licenseNumber: string;
  licenseCategory: string;
  licenseExpiryDate: string;
  isAvailable: boolean;
  notes: string | null;
}

export interface VehicleTripLogDto {
  id: string;
  tripCode: string;
  vehicleRequestId: string;
  requestCode: string;
  vehicleId: string;
  vehicleCode: string;
  plateNumber: string;
  driverId: string | null;
  driverCode: string | null;
  driverNameLo: string | null;
  driverNameEn: string | null;
  destinationLo: string;
  destinationEn: string;
  startOdometerKm: number;
  endOdometerKm: number | null;
  distanceKm: number;
  actualDepartureAtUtc: string;
  actualReturnAtUtc: string | null;
  conditionNotes: string | null;
}

export interface VehicleFuelLogDto {
  id: string;
  fuelCode: string;
  vehicleId: string;
  vehicleCode: string;
  plateNumber: string;
  vehicleModel: string;
  vehicleRequestId: string | null;
  tripLogId: string | null;
  driverId: string | null;
  fueledAtUtc: string;
  fueledDateLocal: string;
  odometerKm: number;
  liters: number;
  unitPrice: number;
  totalCost: number;
  fuelType: VehicleFuelTypeDto;
  stationName: string | null;
  receiptFileId: string | null;
  notes: string | null;
}

export interface VehicleMaintenanceLogDto {
  id: string;
  maintenanceCode: string;
  vehicleId: string;
  vehicleCode: string;
  plateNumber: string;
  vehicleModel: string;
  maintenanceType: VehicleMaintenanceTypeDto;
  status: VehicleMaintenanceStatusDto;
  scheduledDateLocal: string;
  completedDateLocal: string | null;
  vendorName: string | null;
  descriptionLo: string;
  descriptionEn: string;
  odometerKm: number;
  nextServiceKm: number | null;
  nextServiceDateLocal: string | null;
  costAmount: number;
  receiptFileId: string | null;
}

export interface VehicleBookingRowDto {
  id: string;
  requestCode: string;
  requesterUserId: string;
  requesterEmployeeId: string | null;
  requesterNameLo: string;
  requesterNameEn: string;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  vehicleId: string | null;
  vehicleCode: string | null;
  plateNumber: string | null;
  vehicleMakeModel: string | null;
  driverId: string | null;
  driverCode: string | null;
  driverNameLo: string | null;
  driverNameEn: string | null;
  purposeLo: string;
  purposeEn: string;
  destinationLo: string;
  destinationEn: string;
  passengerCount: number;
  requiresDriver: boolean;
  departureAtUtc: string;
  returnAtUtc: string;
  departureDateLocal: string;
  returnDateLocal: string;
  status: VehicleBookingStatusDto;
  workflowInstanceId: string | null;
  cancellationReason: string | null;
  dispatchedAtUtc: string | null;
  returnedAtUtc: string | null;
  notes: string | null;
  tripLog: VehicleTripLogDto | null;
  createdAtUtc: string;
}

export interface VehicleAvailabilitySlotDto {
  requestId: string;
  requestCode: string;
  vehicleId: string | null;
  plateNumber: string | null;
  driverId: string | null;
  departmentCode: string;
  purposeLo: string;
  purposeEn: string;
  destinationLo: string;
  destinationEn: string;
  departureAtUtc: string;
  returnAtUtc: string;
  departureDateLocal: string;
  returnDateLocal: string;
  status: VehicleBookingStatusDto;
}

export interface VehicleReminderDto {
  id: string;
  entityType:
    | 'VEHICLE_REGISTRATION'
    | 'VEHICLE_INSURANCE'
    | 'VEHICLE_INSPECTION'
    | 'VEHICLE_MAINTENANCE'
    | 'DRIVER_LICENSE';
  severity: SecuritySeverity;
  entityId: string;
  code: string;
  labelLo: string;
  labelEn: string;
  dueDateLocal: string | null;
  daysRemaining: number | null;
  odometerKm: number | null;
  nextServiceKm: number | null;
}

export interface VehicleDashboardPayload {
  privacyNotice: {
    gpsCollectionDisabled: boolean;
    messageLo: string;
    messageEn: string;
  };
  kpis: {
    totalVehicles: number;
    availableVehicles: number;
    inUseVehicles: number;
    underMaintenanceVehicles: number;
    pendingBookingsCount: number;
    utilizationRatePct: number;
    monthlyFuelLiters: number;
    monthlyFuelCost: number;
    maintenanceExpenses: number;
    upcomingMaintenanceCount: number;
    expiringAlertsCount: number;
  };
  charts: {
    utilizationByVehicle: Array<{
      vehicleId: string;
      plateNumber: string;
      label: string;
      utilizationRatePct: number;
      tripsCount: number;
      distanceKm: number;
    }>;
    monthlyFuelTrend: Array<{
      month: string;
      liters: number;
      cost: number;
    }>;
    maintenanceExpensesByVehicle: Array<{
      vehicleId: string;
      plateNumber: string;
      cost: number;
    }>;
    byBookingStatus: ChartBucketItem[];
  };
  vehicles: VehicleDto[];
  drivers: DriverDto[];
  bookings: {
    items: VehicleBookingRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  calendarSlots: VehicleAvailabilitySlotDto[];
  tripLogs: VehicleTripLogDto[];
  fuelLogs: VehicleFuelLogDto[];
  maintenanceLogs: VehicleMaintenanceLogDto[];
  reminders: VehicleReminderDto[];
  departments: DepartmentDto[];
}

export interface VehicleDetailPayload {
  vehicle: VehicleDto;
  privacyNotice: {
    gpsCollectionDisabled: boolean;
    messageLo: string;
    messageEn: string;
  };
  summary: {
    totalBookingsCount: number;
    completedTripsCount: number;
    totalDistanceKm: number;
    totalFuelLiters: number;
    totalFuelCost: number;
    totalMaintenanceCost: number;
  };
  requests: VehicleBookingRowDto[];
  tripLogs: VehicleTripLogDto[];
  fuelLogs: VehicleFuelLogDto[];
  maintenanceLogs: VehicleMaintenanceLogDto[];
  reminders: VehicleReminderDto[];
}

// ============================================================================
// Phase B: Leave Management (M04) & HR KPI / Performance Evaluation (M02)
// ============================================================================

export type LeaveAccrualModeDto = 'UPFRONT_ANNUAL' | 'MONTHLY_PRO_RATA' | 'UNLIMITED';
export type LeavePortionDto = 'FULL' | 'AM' | 'PM';
export type LeaveRequestStatusDto =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'RETURNED'
  | 'APPROVED'
  | 'CANCELLATION_PENDING'
  | 'REJECTED'
  | 'CANCELLED';
export type LeaveLedgerTxTypeDto =
  | 'GRANT'
  | 'CARRYOVER'
  | 'ACCRUAL'
  | 'RESERVE'
  | 'RELEASE_RESERVE'
  | 'DEDUCT'
  | 'ADJUSTMENT'
  | 'REVERSAL'
  | 'EXPIRE'
  | 'REFUND';
export type LeaveEntitlementStatusDto = 'ACTIVE' | 'EXPIRED' | 'REVOKED';
export type OvertimeRequestStatusDto =
  'DRAFT' | 'PENDING_APPROVAL' | 'RETURNED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type OvertimeCategoryDto =
  'WEEKDAY_AFTER_SHIFT' | 'WEEKEND_OFF_DAY' | 'PUBLIC_HOLIDAY' | 'UNSPECIFIED';

export interface LeaveTypeDto {
  id: string;
  code: string;
  nameLo: string;
  nameEn: string;
  descriptionLo: string | null;
  descriptionEn: string | null;
  isPaid: boolean;
  allowHalfDay: boolean;
  isDeductible: boolean;
  requiresAttachment: boolean;
  attachmentRequiredAfterDays: number | null;
  defaultAnnualQuotaDays: number;
  maxCarryoverDays: number;
  accrualMode: LeaveAccrualModeDto;
  minAdvanceDays: number;
  sortOrder: number;
  isPlaceholder: boolean;
  isActive: boolean;
}

export interface LeavePolicyDto {
  id: string;
  code: string;
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeNameLo: string;
  leaveTypeNameEn: string;
  departmentId: string | null;
  departmentCode: string | null;
  departmentNameLo: string | null;
  departmentNameEn: string | null;
  nameLo: string;
  nameEn: string;
  annualQuotaDays: number;
  accrualMode: LeaveAccrualModeDto;
  maxCarryoverDays: number;
  minTenureMonths: number;
  requiresAttachmentAfterDays: number | null;
  effectiveFromYear: number;
  carryoverExpiryMonth: number | null;
  carryoverExpiryDay: number | null;
  entitlementExpiresOn: string | null;
  isPlaceholder: boolean;
  isApprovedPolicy: boolean;
  approvedAtUtc: string | null;
  isActive: boolean;
}

export interface LeaveEntitlementDto {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeNameLo: string;
  employeeNameEn: string;
  departmentCode: string;
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeNameLo: string;
  leaveTypeNameEn: string;
  leavePolicyId: string | null;
  year: number;
  entitledDays: number;
  carriedOverDays: number;
  expiredDays: number;
  validFromLocal: string;
  expiresAtLocal: string | null;
  status: LeaveEntitlementStatusDto;
  note: string | null;
  createdAtUtc: string;
}

export interface HolidayCalendarDto {
  id: string;
  code: string;
  year: number;
  nameLo: string;
  nameEn: string;
  departmentId: string | null;
  departmentCode: string | null;
  timezone: string;
  isDefault: boolean;
  isActive: boolean;
  holidaysCount: number;
}

export interface LeaveBalanceDto {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeNameLo: string;
  employeeNameEn: string;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeNameLo: string;
  leaveTypeNameEn: string;
  isDeductible: boolean;
  allowHalfDay: boolean;
  requiresAttachment: boolean;
  attachmentRequiredAfterDays: number | null;
  year: number;
  entitledDays: number;
  carriedOverDays: number;
  accruedDays: number;
  adjustedDays: number;
  expiredDays: number;
  pendingDays: number;
  usedDays: number;
  availableDays: number;
  expiresAtLocal: string | null;
  carryoverExpiresAtLocal: string | null;
  updatedAtUtc: string;
}

export interface LeaveBalanceLedgerDto {
  id: string;
  leaveBalanceId: string;
  leaveRequestId: string | null;
  requestCode: string | null;
  txType: LeaveLedgerTxTypeDto;
  deltaDays: number;
  balanceAfterDays: number;
  reason: string;
  actorDisplayName: string | null;
  createdAtUtc: string;
}

export interface LeaveRequestAttachmentDto {
  id: string;
  fileObjectId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAtUtc: string;
}

export interface LeaveRequestRowDto {
  id: string;
  requestCode: string;
  employeeId: string;
  employeeCode: string;
  employeeNameLo: string;
  employeeNameEn: string;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeNameLo: string;
  leaveTypeNameEn: string;
  isPaid: boolean;
  startDateLocal: string;
  endDateLocal: string;
  startPortion: LeavePortionDto;
  endPortion: LeavePortionDto;
  totalDays: number;
  reasonLo: string;
  reasonEn: string;
  delegateEmployeeId: string | null;
  delegateEmployeeNameLo: string | null;
  delegateEmployeeNameEn: string | null;
  handoverNotes: string | null;
  status: LeaveRequestStatusDto;
  workflowInstanceId: string | null;
  cancellationWorkflowInstanceId: string | null;
  submittedAtUtc: string | null;
  decidedAtUtc: string | null;
  cancelledAtUtc: string | null;
  cancellationReason: string | null;
  attachmentsCount: number;
  createdAtUtc: string;
  canApprove: boolean;
  canCancel: boolean;
}

export interface LeaveRequestDetailDto extends LeaveRequestRowDto {
  attachments: LeaveRequestAttachmentDto[];
  ledgerEntries: LeaveBalanceLedgerDto[];
  workflowStatus: string | null;
  workflowTasks: Array<{
    id: string;
    stageKey: string;
    stageOrder: number;
    status: string;
    assigneeDisplayName: string | null;
    decidedAtUtc: string | null;
    comment: string | null;
  }>;
}

export interface LeaveCalendarEntryDto {
  id: string;
  requestCode: string;
  employeeId: string;
  employeeCode: string;
  employeeNameLo: string;
  employeeNameEn: string;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  leaveTypeCode: string;
  leaveTypeNameLo: string;
  leaveTypeNameEn: string;
  startDateLocal: string;
  endDateLocal: string;
  startPortion: LeavePortionDto;
  endPortion: LeavePortionDto;
  totalDays: number;
  status: LeaveRequestStatusDto;
}

export interface LeaveDashboardPayload {
  policyNotice: {
    configurablePolicies: boolean;
    messageLo: string;
    messageEn: string;
  };
  kpis: {
    totalRequests: number;
    pendingApprovalCount: number;
    approvedCount: number;
    approvedDaysTotal: number;
    onLeaveTodayCount: number;
    utilizationRatePct: number;
    rejectedOrCancelledCount: number;
    activeLeaveTypesCount: number;
  };
  charts: {
    byLeaveType: Array<{
      leaveTypeId: string;
      code: string;
      labelLo: string;
      labelEn: string;
      requestsCount: number;
      daysTotal: number;
    }>;
    byStatus: ChartBucketItem[];
    byDepartment: Array<{
      departmentId: string;
      code: string;
      labelLo: string;
      labelEn: string;
      requestsCount: number;
      daysTotal: number;
    }>;
    monthlyTrend: Array<{
      month: string;
      requestsCount: number;
      daysTotal: number;
    }>;
  };
  leaveTypes: LeaveTypeDto[];
  policies: LeavePolicyDto[];
  entitlements?: LeaveEntitlementDto[];
  recentTransactions?: LeaveBalanceLedgerDto[];
  holidayCalendars?: HolidayCalendarDto[];
  myBalances: LeaveBalanceDto[];
  teamBalances: {
    items: LeaveBalanceDto[];
    total: number;
  };
  requests: {
    items: LeaveRequestRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  calendarEntries: LeaveCalendarEntryDto[];
  departments: DepartmentDto[];
}

export type KpiCycleStatusDto = 'DRAFT' | 'OPEN' | 'REVIEWING' | 'CLOSED' | 'ARCHIVED';
export type EmployeeKpiReviewStatusDto =
  'DRAFT' | 'SELF_SUBMITTED' | 'MANAGER_REVIEWED' | 'PENDING_APPROVAL' | 'COMPLETED' | 'CANCELLED';
export type KpiMetricCategoryDto =
  'OPERATIONAL' | 'STRATEGIC' | 'COMPLIANCE' | 'ATTENDANCE_QUALITY' | 'DEVELOPMENT';

export interface KpiMetricTemplateDto {
  id: string;
  cycleId: string;
  code: string;
  titleLo: string;
  titleEn: string;
  descriptionLo: string | null;
  descriptionEn: string | null;
  category: KpiMetricCategoryDto;
  weightPct: number;
  targetValue: number;
  unitLabel: string;
  departmentId: string | null;
  departmentCode: string | null;
  isActive: boolean;
}

export interface KpiCycleDto {
  id: string;
  cycleCode: string;
  year: number;
  nameLo: string;
  nameEn: string;
  startDateLocal: string;
  endDateLocal: string;
  status: KpiCycleStatusDto;
  departmentId: string | null;
  departmentCode: string | null;
  departmentNameLo: string | null;
  departmentNameEn: string | null;
  templatesCount: number;
  evaluationsCount: number;
  completedCount: number;
  templates: KpiMetricTemplateDto[];
}

export interface KpiEvaluationItemDto {
  id: string;
  templateId: string | null;
  titleLo: string;
  titleEn: string;
  category: KpiMetricCategoryDto;
  weightPct: number;
  targetValue: number;
  unitLabel: string;
  selfActualValue: number | null;
  selfScore: number | null;
  managerActualValue: number | null;
  managerScore: number | null;
  notes: string | null;
  sortOrder: number;
}

export interface KpiEvaluationRowDto {
  id: string;
  evaluationCode: string;
  cycleId: string;
  cycleCode: string;
  cycleNameLo: string;
  cycleNameEn: string;
  year: number;
  employeeId: string;
  employeeCode: string;
  employeeNameLo: string;
  employeeNameEn: string;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  reviewerEmployeeId: string | null;
  reviewerNameLo: string | null;
  reviewerNameEn: string | null;
  status: EmployeeKpiReviewStatusDto;
  selfTotalScore: number | null;
  finalTotalScore: number | null;
  ratingBand: string | null;
  workflowInstanceId: string | null;
  submittedAtUtc: string | null;
  reviewedAtUtc: string | null;
  completedAtUtc: string | null;
  itemsCount: number;
  canSelfSubmit: boolean;
  canManagerReview: boolean;
}

export interface KpiEvaluationDetailDto extends KpiEvaluationRowDto {
  employeeComment: string | null;
  managerComment: string | null;
  hrComment: string | null;
  items: KpiEvaluationItemDto[];
  workflowStatus: string | null;
}

export interface KpiDashboardPayload {
  kpis: {
    activeCyclesCount: number;
    totalEvaluations: number;
    completedEvaluations: number;
    completionRatePct: number;
    averageFinalScore: number;
    pendingSelfCount: number;
    pendingReviewOrApprovalCount: number;
  };
  charts: {
    byStatus: ChartBucketItem[];
    byRatingBand: Array<{ band: string; count: number }>;
    byDepartmentScore: Array<{
      departmentId: string;
      code: string;
      labelLo: string;
      labelEn: string;
      averageScore: number;
      evaluationsCount: number;
    }>;
  };
  cycles: KpiCycleDto[];
  evaluations: {
    items: KpiEvaluationRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  departments: DepartmentDto[];
  advisoryNotice?: {
    employmentDecisionAutomation: false;
    messageLo: string;
    messageEn: string;
  };
}

export interface OvertimeRequestRowDto {
  id: string;
  requestCode: string;
  employeeId: string;
  employeeCode: string;
  employeeNameLo: string;
  employeeNameEn: string;
  departmentId: string;
  departmentCode: string;
  departmentNameLo: string;
  departmentNameEn: string;
  overtimeDateLocal: string;
  startTimeLocal: string;
  endTimeLocal: string;
  requestedMinutes: number;
  actualVerifiedMinutes: number | null;
  approvedPayableMinutes: number | null;
  category: OvertimeCategoryDto;
  reasonLo: string;
  reasonEn: string;
  status: OvertimeRequestStatusDto;
  workflowInstanceId: string | null;
  payrollPolicyNote: string | null;
  submittedAtUtc: string | null;
  decidedAtUtc: string | null;
  verifiedAtUtc: string | null;
  cancelledAtUtc: string | null;
  cancellationReason: string | null;
  createdAtUtc: string;
  canApprove: boolean;
  canCancel: boolean;
}

export interface OvertimeDashboardPayload {
  policyNotice: {
    multipliersHardcoded: false;
    ratePolicyStatus: 'PENDING_LHSE_PAYROLL_POLICY';
    messageLo: string;
    messageEn: string;
  };
  kpis: {
    totalRequests: number;
    pendingApprovalCount: number;
    approvedCount: number;
    requestedHoursTotal: number;
    verifiedHoursTotal: number;
    approvedPayableHoursTotal: number;
  };
  charts: {
    byStatus: ChartBucketItem[];
    byCategory: Array<{ category: OvertimeCategoryDto; count: number; hours: number }>;
    byDepartment: Array<{
      departmentId: string;
      code: string;
      labelLo: string;
      labelEn: string;
      requestsCount: number;
      hoursTotal: number;
    }>;
  };
  requests: {
    items: OvertimeRequestRowDto[];
    total: number;
    page: number;
    pageSize: number;
  };
  departments: DepartmentDto[];
}

export interface PayrollLeaveIntegrationRecordDto {
  requestId: string;
  requestCode: string;
  employeeId: string;
  employeeCode: string;
  departmentCode: string;
  leaveTypeCode: string;
  isPaid: boolean;
  startDateLocal: string;
  endDateLocal: string;
  totalDays: number;
  ratePolicyStatus: 'CONFIGURED_BY_LEAVE_TYPE';
}

export interface OvertimePayrollIntegrationRecordDto {
  overtimeRequestId: string;
  requestCode: string;
  employeeId: string;
  employeeCode: string;
  departmentCode: string;
  overtimeDateLocal: string;
  category: OvertimeCategoryDto;
  requestedMinutes: number;
  actualVerifiedMinutes: number | null;
  approvedPayableMinutes: number;
  hourlyMultiplier: null;
  ratePolicyStatus: 'PENDING_LHSE_PAYROLL_POLICY';
}
