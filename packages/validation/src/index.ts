import { z } from 'zod';

const booleanString = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');

export const apiEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DEPLOYMENT_ENV: z.enum(['development', 'staging', 'production']).default('development'),
    API_RUNTIME_ROLE: z.enum(['combined', 'api', 'worker']).default('combined'),
    TZ: z.string().default('Asia/Vientiane'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4010),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
    REDIS_HOST: z.string().min(1).default('127.0.0.1'),
    REDIS_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
    REDIS_PASSWORD: z.string().optional().default(''),
    STORAGE_DRIVER: z.enum(['s3', 'local-private']).default('local-private'),
    LOCAL_STORAGE_ROOT: z.string().default('./.local-storage'),
    STORAGE_SIGNING_SECRET: z
      .string()
      .min(32, 'STORAGE_SIGNING_SECRET must be at least 32 characters'),
    S3_ENDPOINT: z.string().optional().default(''),
    S3_REGION: z.string().default('ap-southeast-1'),
    S3_BUCKET: z.string().default('moffice-private'),
    S3_ACCESS_KEY: z.string().optional().default(''),
    S3_SECRET_KEY: z.string().optional().default(''),
    S3_FORCE_PATH_STYLE: booleanString.default(true),
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    DEVICE_CREDENTIAL_KEY: z
      .string()
      .min(32, 'DEVICE_CREDENTIAL_KEY must be at least 32 characters'),
    GATEWAY_INTERNAL_TOKEN: z
      .string()
      .min(32, 'GATEWAY_INTERNAL_TOKEN must be at least 32 characters'),
    GATEWAY_URL: z.string().url().default('http://localhost:4020'),
    REQUIRE_DEVICE_INGEST_TLS: booleanString.optional(),
    DEVICE_INGEST_MAX_SKEW_SEC: z.coerce.number().int().min(30).max(3600).default(300),
    COOKIE_SECURE: booleanString.optional(),
    ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(5).max(60).default(15),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    AUTH_LOCKOUT_THRESHOLD: z.coerce.number().int().min(3).max(20).default(5),
    AUTH_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(1000).default(20),
    AUTH_RATE_LIMIT_WINDOW_SEC: z.coerce.number().int().min(10).max(3600).default(60),
    API_RATE_LIMIT_MAX: z.coerce.number().int().min(20).max(50000).default(600),
    API_RATE_LIMIT_WINDOW_SEC: z.coerce.number().int().min(5).max(3600).default(60),
    EXPORT_RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(1000).default(60),
    SWAGGER_ENABLED: booleanString.optional(),
    BACKUP_ENCRYPTION_KEY: z
      .string()
      .min(32, 'BACKUP_ENCRYPTION_KEY must be at least 32 characters')
      .default('dev-only-backup-encryption-key-replace-in-prod-32b'),
    BACKUP_SCHEDULER_ENABLED: booleanString.default(false),
    METRICS_SCRAPE_TOKEN: z.string().optional().default(''),
    ALERT_WEBHOOK_URL: z.string().url().optional().or(z.literal('')).default(''),
    CORS_ORIGINS: z.string().default('http://localhost:3010'),
    DEMO_MODE: booleanString.default(false),
  })
  .superRefine((env, ctx) => {
    if ((env.NODE_ENV === 'production' || env.DEPLOYMENT_ENV !== 'development') && env.DEMO_MODE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DEMO_MODE'],
        message: 'DEMO_MODE cannot be enabled in staging or production',
      });
    }
    if (
      env.NODE_ENV === 'production' &&
      env.BACKUP_ENCRYPTION_KEY.startsWith('dev-only-backup-encryption-key')
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['BACKUP_ENCRYPTION_KEY'],
        message: 'Production requires a dedicated BACKUP_ENCRYPTION_KEY',
      });
    }
    if (env.STORAGE_DRIVER === 's3') {
      if (!env.S3_ENDPOINT) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['S3_ENDPOINT'],
          message: 'S3_ENDPOINT is required when STORAGE_DRIVER=s3',
        });
      }
      if (!env.S3_ACCESS_KEY || !env.S3_SECRET_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['S3_ACCESS_KEY'],
          message: 'S3_ACCESS_KEY and S3_SECRET_KEY are required when STORAGE_DRIVER=s3',
        });
      }
    }
  });

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const gatewayEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  TZ: z.string().default('Asia/Vientiane'),
  GATEWAY_PORT: z.coerce.number().int().min(1).max(65535).default(4020),
  REDIS_HOST: z.string().min(1).default('127.0.0.1'),
  REDIS_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),
  CORE_API_URL: z.string().url('CORE_API_URL must be a valid URL'),
  GATEWAY_INTERNAL_TOKEN: z
    .string()
    .min(32, 'GATEWAY_INTERNAL_TOKEN must be at least 32 characters'),
  GATEWAY_QUEUE_DIR: z.string().default('./.gateway-queue'),
  GATEWAY_POLLING_ENABLED: booleanString.default(true),
  GATEWAY_DEFAULT_POLL_INTERVAL_SEC: z.coerce.number().int().min(10).max(86400).default(60),
  GATEWAY_RECONCILIATION_INTERVAL_SEC: z.coerce.number().int().min(60).max(86400).default(900),
  ALLOW_REAL_DEVICE_ACCESS: booleanString.default(false),
  GATEWAY_TLS_FORWARD_HEADER: booleanString.default(true),
});

export type GatewayEnv = z.infer<typeof gatewayEnvSchema>;

export const webEnvSchema = z.object({
  NEXT_PUBLIC_APP_NAME: z.string().default('M-Office'),
  NEXT_PUBLIC_DEFAULT_LOCALE: z.enum(['lo', 'en']).default('lo'),
  NEXT_PUBLIC_TIMEZONE: z.string().default('Asia/Vientiane'),
  NEXT_PUBLIC_API_URL: z.string().url().default('http://localhost:4010/api/v1'),
});

export function validateEnv<T extends z.ZodTypeAny>(
  schema: T,
  rawEnv: Record<string, unknown>,
): z.infer<T> {
  const parsed = schema.safeParse(rawEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Environment validation failed: ${details}`);
  }
  return parsed.data;
}

export const dataScopeSchema = z.enum(['GLOBAL', 'DEPARTMENT', 'ASSIGNED', 'OWN']);

export const passwordPolicySchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128)
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one digit');

export const loginSchema = z.object({
  identifier: z.string().trim().min(2).max(180),
  password: z.string().min(1).max(128),
  mfaCode: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z-]{6,16}$/)
    .optional(),
});

export const mfaVerifySchema = z.object({
  challengeToken: z.string().min(10),
  code: z.string().trim().min(6).max(16),
});

export const mfaConfirmSchema = z.object({
  setupToken: z.string().min(10),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

export const mfaDisableSchema = z.object({
  password: z.string().min(1).max(128),
  code: z.string().trim().min(6).max(16),
});

export const activateAccountSchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: passwordPolicySchema,
});

export const passwordResetRequestSchema = z.object({
  identifier: z.string().trim().min(2).max(180),
});

export const passwordResetConfirmSchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: passwordPolicySchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordPolicySchema,
});

export const dashboardQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z.string().max(64).optional(),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  search: z.string().max(120).optional(),
  departmentId: z.string().max(64).optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  crossFilterKey: z.string().max(64).optional(),
  crossFilterValue: z.string().max(120).optional(),
});

export const exportRequestSchema = z.object({
  format: z.enum(['xlsx', 'pdf']),
  locale: z.enum(['lo', 'en']).default('lo'),
  departmentId: z.string().max(64).optional(),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  crossFilterKey: z.string().max(64).optional(),
  crossFilterValue: z.string().max(120).optional(),
  search: z.string().max(120).optional(),
});

export const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/),
  email: z.string().trim().email().max(180),
  displayNameLo: z.string().trim().min(2).max(200),
  displayNameEn: z.string().trim().min(2).max(200),
  departmentId: z.string().uuid(),
  initialPassword: passwordPolicySchema.optional(),
  roleAssignments: z
    .array(
      z.object({
        roleId: z.string().uuid(),
        departmentScopeId: z.string().uuid().nullable().optional(),
      }),
    )
    .min(1),
});

export const updateUserSchema = z.object({
  email: z.string().trim().email().max(180).optional(),
  displayNameLo: z.string().trim().min(2).max(200).optional(),
  displayNameEn: z.string().trim().min(2).max(200).optional(),
  departmentId: z.string().uuid().optional(),
  isActive: z.boolean().optional(),
});

export const assignUserRolesSchema = z.object({
  roleAssignments: z
    .array(
      z.object({
        roleId: z.string().uuid(),
        departmentScopeId: z.string().uuid().nullable().optional(),
      }),
    )
    .min(1),
});

export const lockUserSchema = z.object({
  reason: z.string().trim().min(3).max(255),
});

export const createRoleSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(/^[A-Z0-9_]+$/),
  nameLo: z.string().trim().min(2).max(160),
  nameEn: z.string().trim().min(2).max(160),
  defaultScope: dataScopeSchema.default('OWN'),
  isActive: z.boolean().default(true),
});

export const updateRoleSchema = z.object({
  nameLo: z.string().trim().min(2).max(160).optional(),
  nameEn: z.string().trim().min(2).max(160).optional(),
  defaultScope: dataScopeSchema.optional(),
  isActive: z.boolean().optional(),
});

export const updateRolePermissionsSchema = z.object({
  grants: z.array(
    z.object({
      permissionId: z.string().uuid(),
      dataScope: dataScopeSchema,
    }),
  ),
});

export const organizationSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  defaultLocale: z.enum(['lo', 'en']).default('lo'),
  timezone: z.string().default('Asia/Vientiane'),
});

export const departmentSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
  isActive: z.boolean().default(true),
});

export const positionSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/),
  titleLo: z.string().trim().min(2).max(200),
  titleEn: z.string().trim().min(2).max(200),
  departmentCode: z.string().trim().min(2).max(32).optional(),
  rankLevel: z.coerce.number().int().min(1).max(50).default(1),
  isActive: z.boolean().default(true),
});

export const moduleCodeSchema = z.enum([
  'M01',
  'M02',
  'M03',
  'M04',
  'M05',
  'M06',
  'M07',
  'M08',
  'M09',
  'M10',
  'M11',
  'M12',
  'M13',
  'M14',
  'M15',
]);

export const storagePresignUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.enum([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'text/csv',
    'application/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ]),
  sizeBytes: z.coerce
    .number()
    .int()
    .min(1)
    .max(25 * 1024 * 1024),
  moduleCode: moduleCodeSchema,
});

export const confirmStorageUploadSchema = z.object({
  sha256: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
});

export const globalSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(25).default(12),
});

export const widgetPreferencesSchema = z.object({
  hiddenWidgetIds: z.array(z.string().trim().min(1).max(64)).max(50).default([]),
  widgetOrder: z.array(z.string().trim().min(1).max(64)).max(50).default([]),
  compactDensity: z.boolean().default(false),
});

const optionalDateString = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date')
  .optional()
  .or(z.literal(''));

export const employmentStatusSchema = z.enum([
  'ACTIVE',
  'PROBATION',
  'ON_LEAVE',
  'SUSPENDED',
  'TERMINATED',
]);

export const genderSchema = z.enum(['MALE', 'FEMALE', 'OTHER']);
export const contractTypeSchema = z.enum(['PERMANENT', 'FIXED_TERM', 'PROBATION', 'CONSULTANT']);
export const contractStatusSchema = z.enum(['ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'TERMINATED']);
export const employeeDocTypeSchema = z.enum([
  'NATIONAL_ID',
  'CV',
  'CONTRACT',
  'CERTIFICATE',
  'PHOTO',
  'OTHER',
]);

export const createEmployeeSchema = z.object({
  employeeCode: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/i, 'Alphanumeric, underscore, or hyphen only'),
  fullNameLo: z.string().trim().min(2).max(200),
  fullNameEn: z.string().trim().min(2).max(200),
  gender: genderSchema.optional().nullable(),
  dateOfBirth: optionalDateString.nullable(),
  nationalId: z.string().trim().max(64).optional().nullable(),
  personalPhone: z.string().trim().max(48).optional().nullable(),
  workPhone: z.string().trim().max(48).optional().nullable(),
  workEmail: z.string().trim().email().max(180).optional().or(z.literal('')).nullable(),
  addressLo: z.string().trim().max(500).optional().nullable(),
  addressEn: z.string().trim().max(500).optional().nullable(),
  salaryGradeNote: z.string().trim().max(120).optional().nullable(),
  departmentId: z.string().uuid(),
  positionId: z.string().uuid().optional().nullable(),
  managerId: z.string().uuid().optional().nullable(),
  employmentStatus: employmentStatusSchema.default('ACTIVE'),
  hireDate: optionalDateString.nullable(),
  initialContract: z
    .object({
      contractNo: z.string().trim().min(2).max(64),
      contractType: contractTypeSchema,
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      endDate: optionalDateString.nullable(),
      notes: z.string().trim().max(500).optional(),
    })
    .optional(),
});

export const updateEmployeeSchema = z.object({
  fullNameLo: z.string().trim().min(2).max(200).optional(),
  fullNameEn: z.string().trim().min(2).max(200).optional(),
  gender: genderSchema.optional().nullable(),
  dateOfBirth: optionalDateString.nullable(),
  nationalId: z.string().trim().max(64).optional().nullable(),
  personalPhone: z.string().trim().max(48).optional().nullable(),
  workPhone: z.string().trim().max(48).optional().nullable(),
  workEmail: z.string().trim().email().max(180).optional().or(z.literal('')).nullable(),
  addressLo: z.string().trim().max(500).optional().nullable(),
  addressEn: z.string().trim().max(500).optional().nullable(),
  salaryGradeNote: z.string().trim().max(120).optional().nullable(),
  departmentId: z.string().uuid().optional(),
  positionId: z.string().uuid().optional().nullable(),
  managerId: z.string().uuid().optional().nullable(),
  employmentStatus: employmentStatusSchema.optional(),
  hireDate: optionalDateString.nullable(),
  changeNote: z.string().trim().max(500).optional(),
});

export const deactivateEmployeeSchema = z.object({
  reason: z.string().trim().min(3).max(255),
  effectiveDate: optionalDateString,
});

export const createContractSchema = z.object({
  contractNo: z.string().trim().min(2).max(64),
  contractType: contractTypeSchema,
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: optionalDateString.nullable(),
  fileObjectId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const updateContractSchema = z.object({
  contractType: contractTypeSchema.optional(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  endDate: optionalDateString.nullable(),
  status: contractStatusSchema.optional(),
  fileObjectId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const attachEmployeeDocumentSchema = z.object({
  docType: employeeDocTypeSchema,
  titleLo: z.string().trim().min(2).max(200),
  titleEn: z.string().trim().min(2).max(200),
  fileObjectId: z.string().uuid(),
  issuedAt: optionalDateString.nullable(),
  expiresAt: optionalDateString.nullable(),
  isConfidential: z.boolean().default(true),
});

export const upsertEmployeeContactSchema = z.object({
  contactName: z.string().trim().min(2).max(160),
  relationshipLo: z.string().trim().min(1).max(80),
  relationshipEn: z.string().trim().min(1).max(80),
  phone: z.string().trim().min(4).max(48),
  alternatePhone: z.string().trim().max(48).optional().nullable(),
  email: z.string().trim().email().max(180).optional().or(z.literal('')).nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  isEmergency: z.boolean().default(true),
  isPrimary: z.boolean().default(false),
});

export const createHrDepartmentSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  descriptionLo: z.string().trim().max(500).optional().nullable(),
  descriptionEn: z.string().trim().max(500).optional().nullable(),
  parentId: z.string().uuid().optional().nullable(),
  headEmployeeId: z.string().uuid().optional().nullable(),
  sortOrder: z.coerce.number().int().min(0).max(999).default(10),
  isActive: z.boolean().default(true),
});

export const updateHrDepartmentSchema = z.object({
  nameLo: z.string().trim().min(2).max(200).optional(),
  nameEn: z.string().trim().min(2).max(200).optional(),
  descriptionLo: z.string().trim().max(500).optional().nullable(),
  descriptionEn: z.string().trim().max(500).optional().nullable(),
  parentId: z.string().uuid().optional().nullable(),
  headEmployeeId: z.string().uuid().optional().nullable(),
  sortOrder: z.coerce.number().int().min(0).max(999).optional(),
  isPlaceholder: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export const createHrPositionSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/),
  titleLo: z.string().trim().min(2).max(200),
  titleEn: z.string().trim().min(2).max(200),
  departmentId: z.string().uuid().optional().nullable(),
  jobGradeId: z.string().uuid().optional().nullable(),
  isActive: z.boolean().default(true),
});

export const updateHrPositionSchema = z.object({
  titleLo: z.string().trim().min(2).max(200).optional(),
  titleEn: z.string().trim().min(2).max(200).optional(),
  departmentId: z.string().uuid().optional().nullable(),
  jobGradeId: z.string().uuid().optional().nullable(),
  isActive: z.boolean().optional(),
});

export const hrImportPreviewRequestSchema = z.object({
  fileObjectId: z.string().uuid(),
});

export const hrImportRowDataSchema = z.object({
  employeeCode: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/i),
  fullNameLo: z.string().trim().min(2).max(200),
  fullNameEn: z.string().trim().min(2).max(200),
  departmentCode: z.string().trim().min(2).max(32),
  positionCode: z.string().trim().max(32).optional(),
  managerCode: z.string().trim().max(32).optional(),
  workEmail: z.string().trim().email().max(180).optional(),
  employmentStatus: employmentStatusSchema.default('ACTIVE'),
  hireDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  gender: genderSchema.optional(),
  contractNo: z.string().trim().max(64).optional(),
  contractType: contractTypeSchema.optional(),
  contractStartDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  contractEndDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export const hrImportCommitRequestSchema = z.object({
  rows: z.array(hrImportRowDataSchema).min(1).max(500),
});

export const attendanceStatusSchema = z.enum([
  'PRESENT',
  'LATE',
  'LEAVE',
  'ABSENT',
  'HOLIDAY',
  'BUSINESS_TRIP',
  'MISSING_PUNCH',
  'NOT_YET_DUE',
]);

export const attendanceInOutStateSchema = z.enum([
  'CHECK_IN',
  'CHECK_OUT',
  'BREAK_OUT',
  'BREAK_IN',
  'AUTO',
]);

export const attendanceVerifyModeSchema = z.enum([
  'FINGERPRINT',
  'CARD',
  'PIN',
  'MANUAL',
  'IMPORT',
]);

export const attendanceCorrectionTypeSchema = z.enum([
  'MISSING_CHECK_IN',
  'MISSING_CHECK_OUT',
  'MISSING_BOTH',
  'TIME_ADJUSTMENT',
  'BUSINESS_TRIP',
]);

export const holidayScopeSchema = z.enum(['NATIONAL', 'ORGANIZATION', 'DEPARTMENT']);

export const hhmmTimeSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm 24h time format');

export const isoDateOnlySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date');

export const createWorkScheduleSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  timezone: z.string().trim().min(3).max(64).default('Asia/Vientiane'),
  workingDays: z.array(z.coerce.number().int().min(1).max(7)).min(1).max(7),
  evaluationCutoffLocal: hhmmTimeSchema,
  duplicateDebounceSeconds: z.coerce.number().int().min(0).max(3600).default(120),
  overtimeMinMinutes: z.coerce.number().int().min(0).max(480).default(30),
  overtimeMaxDailyMinutes: z.coerce.number().int().min(0).max(720).default(240),
  departmentId: z.string().uuid().optional().nullable(),
  isPlaceholder: z.boolean().default(false),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export const updateWorkScheduleSchema = createWorkScheduleSchema.omit({ code: true }).partial();

export const createShiftSchema = z.object({
  workScheduleId: z.string().uuid(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  startTimeLocal: hhmmTimeSchema,
  endTimeLocal: hhmmTimeSchema,
  isOvernight: z.boolean().default(false),
  breakStartLocal: hhmmTimeSchema.optional().nullable(),
  breakEndLocal: hhmmTimeSchema.optional().nullable(),
  breakMinutes: z.coerce.number().int().min(0).max(240).default(0),
  graceLateMinutes: z.coerce.number().int().min(0).max(180).default(0),
  graceEarlyLeaveMinutes: z.coerce.number().int().min(0).max(180).default(0),
  missingCheckoutCutoffMinutes: z.coerce.number().int().min(30).max(960).default(240),
  standardWorkMinutes: z.coerce.number().int().min(60).max(960).default(480),
  overtimeEnabled: z.boolean().default(true),
  isPlaceholder: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export const updateShiftSchema = createShiftSchema
  .omit({ code: true, workScheduleId: true })
  .partial();

export const assignEmployeeShiftSchema = z
  .object({
    employeeId: z.string().uuid(),
    workScheduleId: z.string().uuid(),
    shiftId: z.string().uuid(),
    effectiveFrom: isoDateOnlySchema,
    effectiveTo: isoDateOnlySchema.optional().nullable(),
    note: z.string().trim().max(300).optional().nullable(),
  })
  .refine((v) => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom, {
    message: 'effectiveTo must be on or after effectiveFrom',
    path: ['effectiveTo'],
  });

export const bulkAssignDepartmentShiftSchema = z
  .object({
    departmentId: z.string().uuid(),
    workScheduleId: z.string().uuid(),
    shiftId: z.string().uuid(),
    effectiveFrom: isoDateOnlySchema,
    effectiveTo: isoDateOnlySchema.optional().nullable(),
    note: z.string().trim().max(300).optional().nullable(),
  })
  .refine((v) => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom, {
    message: 'effectiveTo must be on or after effectiveFrom',
    path: ['effectiveTo'],
  });

export const createHolidaySchema = z.object({
  holidayDate: isoDateOnlySchema,
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  scope: holidayScopeSchema.default('NATIONAL'),
  departmentId: z.string().uuid().optional().nullable(),
  isPaid: z.boolean().default(true),
  isRecurring: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export const updateHolidaySchema = createHolidaySchema.partial();

export const recordPunchSchema = z.object({
  employeeId: z.string().uuid().optional(),
  punchTimeUtc: z.string().datetime().optional(),
  punchDate: isoDateOnlySchema.optional(),
  punchTimeLocal: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/)
    .optional(),
  punchType: attendanceInOutStateSchema.default('AUTO'),
  note: z.string().trim().max(240).optional(),
});

export const processAttendanceSchema = z
  .object({
    from: isoDateOnlySchema,
    to: isoDateOnlySchema,
    departmentId: z.string().uuid().optional(),
    employeeId: z.string().uuid().optional(),
  })
  .refine((v) => v.to >= v.from, {
    message: 'to date must be on or after from date',
    path: ['to'],
  });

export const attendanceTimesheetQuerySchema = z.object({
  employeeId: z.string().uuid().optional(),
  period: z.enum(['daily', 'weekly', 'monthly']).default('monthly'),
  anchorDate: isoDateOnlySchema.optional(),
});

export const createAttendanceCorrectionSchema = z.object({
  employeeId: z.string().uuid().optional(),
  attendanceDate: isoDateOnlySchema,
  correctionType: attendanceCorrectionTypeSchema,
  requestedCheckInLocal: hhmmTimeSchema.optional().nullable(),
  requestedCheckOutLocal: hhmmTimeSchema.optional().nullable(),
  requestedCheckOutNextDay: z.boolean().default(false),
  reason: z.string().trim().min(3).max(500),
  destination: z.string().trim().max(200).optional().nullable(),
  attachmentFileId: z.string().uuid().optional().nullable(),
});

export const reviewAttendanceCorrectionSchema = z.object({
  reviewNote: z.string().trim().max(500).optional().nullable(),
});

export const attendanceImportPreviewSchema = z.object({
  fileObjectId: z.string().uuid(),
});

export const attendanceImportRowSchema = z.object({
  employeeCode: z.string().trim().min(2).max(32),
  punchDate: isoDateOnlySchema,
  punchTime: z
    .string()
    .trim()
    .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/),
  punchTimeUtc: z.string().datetime(),
  punchType: attendanceInOutStateSchema.default('AUTO'),
  note: z.string().trim().max(240).optional(),
});

export const attendanceImportCommitSchema = z.object({
  rows: z.array(attendanceImportRowSchema).min(1).max(1000),
});

// Phase 07: ZKTeco K50 Integration & Gateway Validation Schemas
export const deviceModelSchema = z.enum(['ZKTECO_K50']);
export const deviceConnectionModeSchema = z.enum(['TCP_IP', 'USB_IMPORT', 'MOCK']);
export const deviceHealthStatusSchema = z.enum([
  'ONLINE',
  'OFFLINE',
  'DEGRADED',
  'STANDBY',
  'UNCONFIGURED',
]);
export const hardwareCompatibilityStatusSchema = z.enum([
  'PENDING_PHYSICAL_TEST',
  'PRECHECK_PASSED',
  'PHYSICAL_VERIFIED',
  'FAILED',
]);
export const quarantineStatusSchema = z.enum(['UNMAPPED', 'RESOLVED', 'IGNORED']);

const FORBIDDEN_TEMPLATE_OR_MUTATION_KEYS = [
  'fingerprintTemplate',
  'fingerprintTemplates',
  'templateData',
  'biometricTemplate',
  'deleteLogsAfterSync',
  'clearLogs',
  'clearDeviceLogs',
  'resetDevice',
] as const;

export function isPrivateOrVpnIpv4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host.trim());
  if (!match) return false;
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
  if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
  const a = octets[0]!;
  const b = octets[1]!;
  if (a === 10) return true; // RFC1918 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT VPN 100.64.0.0/10
  if (a === 127) return true; // Localhost loopback for isolated local tests
  return false;
}

export const privateDeviceHostSchema = z
  .string()
  .trim()
  .min(7)
  .max(64)
  .refine((val) => isPrivateOrVpnIpv4(val), {
    message: 'Device endpoint host must be an authorized private VLAN/VPN IPv4 address.',
  });

export const createBiometricDeviceSchema = z.object({
  deviceCode: z
    .string()
    .trim()
    .min(3)
    .max(48)
    .regex(/^[A-Z0-9._-]+$/, 'Expected uppercase letters, digits, ., _, or -'),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  manufacturer: z.string().trim().min(2).max(80).default('ZKTeco'),
  model: deviceModelSchema.default('ZKTECO_K50'),
  serialNumber: z.string().trim().max(64).optional().nullable(),
  connectionMode: deviceConnectionModeSchema.default('MOCK'),
  locationLabel: z.string().trim().max(160).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  endpointHost: privateDeviceHostSchema.optional().nullable(),
  endpointPort: z.coerce.number().int().min(1).max(65535).optional().nullable(),
  commKey: z.string().trim().min(1).max(64).optional().nullable(),
  tlsRequired: z.boolean().default(true),
  timezone: z.string().trim().min(3).max(64).default('Asia/Vientiane'),
  pollingIntervalSec: z.coerce.number().int().min(10).max(86400).default(60),
  reconciliationIntervalSec: z.coerce.number().int().min(60).max(86400).default(900),
  reconciliationWindowMinutes: z.coerce.number().int().min(60).max(10080).default(1440),
  clockDriftThresholdSec: z.coerce.number().int().min(5).max(3600).default(60),
  firmwareVersion: z.string().trim().max(64).optional().nullable(),
  sdkVersion: z.string().trim().max(64).optional().nullable(),
  isActive: z.boolean().default(true),
});

export const updateBiometricDeviceSchema = createBiometricDeviceSchema
  .omit({ deviceCode: true })
  .partial();

export const authorizeDeviceHardwareSchema = z.object({
  firmwareVersion: z.string().trim().min(2).max(64),
  sdkVersion: z.string().trim().min(2).max(64),
  readOnlyCommandsConfirmed: z.boolean(),
  explicitAuthorizationGranted: z.boolean(),
  authorizationNote: z.string().trim().min(5).max(300),
  markPhysicalVerified: z.boolean().default(false),
});

export const upsertDeviceUserMappingSchema = z.object({
  deviceId: z.string().uuid(),
  deviceUserId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/),
  deviceUserNameRaw: z.string().trim().max(160).optional().nullable(),
  employeeId: z.string().uuid(),
  isActive: z.boolean().default(true),
});

export const resolveQuarantineSchema = z.object({
  employeeId: z.string().uuid(),
  createMapping: z.boolean().default(true),
  resolveAllForUser: z.boolean().default(true),
  runDailyReconcile: z.boolean().default(true),
});

export const usbDeviceImportSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  fileFormat: z.enum(['DAT', 'CSV', 'JSON']),
  content: z.string().min(1).max(2_000_000),
  runDailyReconcile: z.boolean().default(true),
  deviceClockUtc: z.string().datetime().optional().nullable(),
});

export const triggerDeviceSyncSchema = z.object({
  triggerType: z.enum(['MANUAL_ADMIN', 'RECONCILIATION']).default('MANUAL_ADMIN'),
  mockScenario: z
    .object({
      punches: z
        .array(
          z.object({
            deviceUserId: z.string().trim().min(1).max(64),
            deviceUserNameRaw: z.string().trim().max(160).optional(),
            punchTimeLocal: z.string().trim().min(10).max(32),
            verifyMode: attendanceVerifyModeSchema.default('FINGERPRINT'),
            inOutState: attendanceInOutStateSchema.default('AUTO'),
            isDelayedRecord: z.boolean().optional(),
          }),
        )
        .max(200)
        .optional(),
      simulatedClockDriftSec: z.coerce.number().int().min(-86400).max(86400).optional(),
      simulateOffline: z.boolean().optional(),
    })
    .optional(),
});

export const ingestAttendanceEventItemSchema = z
  .object({
    externalEventId: z.string().trim().min(3).max(128),
    deviceUserId: z.string().trim().min(1).max(64),
    deviceUserNameRaw: z.string().trim().max(160).optional().nullable(),
    punchTimeUtc: z.string().datetime().optional(),
    punchTimeLocal: z.string().trim().min(10).max(32).optional(),
    rawDeviceTimestamp: z.string().trim().min(4).max(64),
    verifyMode: attendanceVerifyModeSchema.default('FINGERPRINT'),
    inOutState: attendanceInOutStateSchema.default('AUTO'),
    isDelayedRecord: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine((item, ctx) => {
    if (!item.punchTimeUtc && !item.punchTimeLocal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Either punchTimeUtc or punchTimeLocal is required.',
      });
    }
  });

export const ingestAttendanceEventsSchema = z
  .object({
    deviceCode: z.string().trim().min(3).max(48),
    batchId: z.string().trim().min(6).max(96),
    adapterType: deviceConnectionModeSchema,
    triggerType: z.enum([
      'SCHEDULED_POLL',
      'RECONCILIATION',
      'MANUAL_ADMIN',
      'USB_UPLOAD',
      'WEBHOOK_PUSH',
      'RETRY_QUEUE',
    ]),
    deviceClockUtc: z.string().datetime().optional().nullable(),
    cursorFromUtc: z.string().datetime().optional().nullable(),
    cursorToUtc: z.string().datetime().optional().nullable(),
    queuePendingCount: z.coerce.number().int().min(0).max(100000).optional(),
    runDailyReconcile: z.boolean().optional().default(true),
    events: z.array(ingestAttendanceEventItemSchema).max(500),
  })
  .strict();

export function hasForbiddenBiometricOrMutationFields(rawPayload: unknown): string | null {
  if (!rawPayload || typeof rawPayload !== 'object') return null;
  const checkObj = (obj: Record<string, unknown>): string | null => {
    for (const forbidden of FORBIDDEN_TEMPLATE_OR_MUTATION_KEYS) {
      if (forbidden in obj) return forbidden;
    }
    return null;
  };
  const topHit = checkObj(rawPayload as Record<string, unknown>);
  if (topHit) return topHit;
  const maybeEvents = (rawPayload as { events?: unknown[] }).events;
  if (Array.isArray(maybeEvents)) {
    for (const item of maybeEvents) {
      if (item && typeof item === 'object') {
        const hit = checkObj(item as Record<string, unknown>);
        if (hit) return hit;
      }
    }
  }
  return null;
}

// Phase 09: Shared Digital Approval Engine Validation Schemas
export const approvalRequestTypeSchema = z.enum([
  'ATTENDANCE_CORRECTION',
  'LEAVE_REQUEST',
  'DOCUMENT_APPROVAL',
  'ASSET_TRANSFER',
  'VEHICLE_BOOKING',
  'INTERNAL_REQUEST',
]);

export const workflowStepExecutionModeSchema = z.enum([
  'SEQUENTIAL',
  'PARALLEL_ALL',
  'PARALLEL_ANY',
]);

export const workflowApproverTypeSchema = z.enum([
  'DIRECT_MANAGER',
  'DEPARTMENT_HEAD',
  'ROLE',
  'NAMED_USER',
  'REQUESTER_DEPARTMENT_ROLE',
]);

export const workflowInstanceStatusSchema = z.enum([
  'PENDING',
  'IN_REVIEW',
  'RETURNED',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
]);

export const workflowConditionSchema = z.object({
  field: z.string().trim().min(1).max(64),
  op: z.enum(['EQ', 'NEQ', 'GT', 'GTE', 'LT', 'LTE', 'IN', 'EXISTS']),
  value: z
    .union([
      z.string(),
      z.number(),
      z.boolean(),
      z.array(z.union([z.string(), z.number(), z.boolean()])),
    ])
    .optional(),
});

export const workflowStepInputSchema = z
  .object({
    stageOrder: z.coerce.number().int().min(1).max(20),
    stepOrder: z.coerce.number().int().min(1).max(50),
    stageKey: z
      .string()
      .trim()
      .min(2)
      .max(48)
      .regex(/^[A-Z0-9_-]+$/),
    executionMode: workflowStepExecutionModeSchema.default('SEQUENTIAL'),
    nameLo: z.string().trim().min(2).max(200),
    nameEn: z.string().trim().min(2).max(200),
    approverType: workflowApproverTypeSchema,
    approverRoleId: z.string().uuid().optional().nullable(),
    approverUserId: z.string().uuid().optional().nullable(),
    departmentId: z.string().uuid().optional().nullable(),
    conditionJson: workflowConditionSchema.optional().nullable(),
    slaHours: z.coerce.number().int().min(1).max(720).default(24),
    reminderHoursBeforeSla: z.coerce.number().int().min(0).max(168).default(4),
    escalationTargetType: workflowApproverTypeSchema.optional().nullable(),
    escalationRoleId: z.string().uuid().optional().nullable(),
    escalationUserId: z.string().uuid().optional().nullable(),
    allowDelegation: z.boolean().default(true),
    requireCommentOnApprove: z.boolean().default(false),
  })
  .superRefine((step, ctx) => {
    if (
      (step.approverType === 'ROLE' || step.approverType === 'REQUESTER_DEPARTMENT_ROLE') &&
      !step.approverRoleId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'approverRoleId is required when approverType is ROLE.',
        path: ['approverRoleId'],
      });
    }
    if (step.approverType === 'NAMED_USER' && !step.approverUserId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'approverUserId is required when approverType is NAMED_USER.',
        path: ['approverUserId'],
      });
    }
  });

export const createWorkflowDefinitionSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[A-Z0-9_-]+$/),
  requestType: approvalRequestTypeSchema,
  moduleCode: z.enum(['M03', 'M04', 'M05', 'M07', 'M08', 'M09', 'M10', 'M12', 'M15']),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  descriptionLo: z.string().trim().max(500).optional().nullable(),
  descriptionEn: z.string().trim().max(500).optional().nullable(),
  allowSelfApproval: z.boolean().default(false),
  changeSummary: z.string().trim().max(300).optional().nullable(),
  steps: z.array(workflowStepInputSchema).min(1).max(30),
});

export const publishWorkflowVersionSchema = z.object({
  nameLo: z.string().trim().min(2).max(200).optional(),
  nameEn: z.string().trim().min(2).max(200).optional(),
  descriptionLo: z.string().trim().max(500).optional().nullable(),
  descriptionEn: z.string().trim().max(500).optional().nullable(),
  allowSelfApproval: z.boolean().optional(),
  isActive: z.boolean().optional(),
  changeSummary: z.string().trim().min(2).max(300),
  steps: z.array(workflowStepInputSchema).min(1).max(30),
});

export const submitInternalApprovalSchema = z.object({
  definitionCode: z.string().trim().max(64).optional(),
  requestType: approvalRequestTypeSchema.default('INTERNAL_REQUEST'),
  titleLo: z.string().trim().min(2).max(255),
  titleEn: z.string().trim().min(2).max(255),
  summaryLo: z.string().trim().max(500).optional().nullable(),
  summaryEn: z.string().trim().max(500).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  contextJson: z.record(z.string(), z.unknown()).optional(),
  attachmentFileIds: z.array(z.string().uuid()).max(10).optional(),
  acknowledgeNonLegalNotice: z.boolean().default(true),
});

export const actApprovalInstanceSchema = z
  .object({
    action: z.enum(['APPROVE', 'REJECT', 'RETURN_FOR_CORRECTION']),
    taskId: z.string().uuid().optional(),
    comment: z.string().trim().max(1000).optional().nullable(),
    attachmentFileIds: z.array(z.string().uuid()).max(10).optional(),
    acknowledgeNonLegalNotice: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (
      (val.action === 'REJECT' || val.action === 'RETURN_FOR_CORRECTION') &&
      (!val.comment || val.comment.trim().length < 2)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A descriptive comment is required when rejecting or returning a request.',
        path: ['comment'],
      });
    }
  });

export const resubmitApprovalInstanceSchema = z.object({
  comment: z.string().trim().max(1000).optional().nullable(),
  titleLo: z.string().trim().min(2).max(255).optional(),
  titleEn: z.string().trim().min(2).max(255).optional(),
  summaryLo: z.string().trim().max(500).optional().nullable(),
  summaryEn: z.string().trim().max(500).optional().nullable(),
  contextJson: z.record(z.string(), z.unknown()).optional(),
  attachmentFileIds: z.array(z.string().uuid()).max(10).optional(),
});

export const cancelApprovalInstanceSchema = z.object({
  comment: z.string().trim().max(500).optional().nullable(),
});

export const createDelegationSchema = z
  .object({
    delegateUserId: z.string().uuid(),
    delegatorUserId: z.string().uuid().optional(),
    requestType: approvalRequestTypeSchema.optional().nullable(),
    departmentId: z.string().uuid().optional().nullable(),
    reason: z.string().trim().min(2).max(300),
    validFromUtc: z.string().datetime(),
    validToUtc: z.string().datetime(),
  })
  .superRefine((d, ctx) => {
    if (Date.parse(d.validToUtc) <= Date.parse(d.validFromUtc)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'validToUtc must be after validFromUtc.',
        path: ['validToUtc'],
      });
    }
  });

export const approvalDashboardQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  departmentId: z.string().uuid().optional(),
  requestType: approvalRequestTypeSchema.optional(),
  status: workflowInstanceStatusSchema.optional(),
  q: z.string().trim().max(120).optional(),
  overdueOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const approvalExportSchema = z.object({
  format: z.enum(['xlsx', 'pdf']).default('xlsx'),
  locale: z.enum(['lo', 'en']).default('lo'),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  departmentId: z.string().uuid().optional(),
  requestType: approvalRequestTypeSchema.optional(),
  status: workflowInstanceStatusSchema.optional(),
});

// Phase 10: Document Management System (M05) Schemas
export const documentDirectionSchema = z.enum(['INCOMING', 'OUTGOING', 'INTERNAL_MEMO']);
export const documentConfidentialitySchema = z.enum([
  'PUBLIC',
  'INTERNAL',
  'DEPARTMENT_RESTRICTED',
  'CONFIDENTIAL',
  'SECRET',
]);
export const documentStatusSchema = z.enum([
  'DRAFT',
  'SUBMITTED',
  'REVIEWING',
  'APPROVED',
  'DISPATCHED',
  'RETURNED',
  'REJECTED',
  'ARCHIVED',
]);
export const documentRoutingDirectiveSchema = z.enum([
  'FOR_ACTION',
  'FOR_REVIEW',
  'FOR_INFORMATION',
  'FOR_SIGNATURE',
  'FOR_ARCHIVE',
]);

export const createDocumentCategorySchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(/^[A-Z0-9_-]+$/),
  nameLo: z.string().trim().min(2).max(160),
  nameEn: z.string().trim().min(2).max(160),
  defaultConfidentiality: documentConfidentialitySchema.default('INTERNAL'),
  retentionYears: z.coerce.number().int().min(1).max(100).default(5),
});

export const upsertDocumentRegistrySchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(48)
    .regex(/^[A-Z0-9_-]+$/),
  direction: documentDirectionSchema,
  nameLo: z.string().trim().min(2).max(160),
  nameEn: z.string().trim().min(2).max(160),
  prefixPattern: z.string().trim().min(3).max(48),
  fiscalYear: z.coerce.number().int().min(2020).max(2100),
  padLength: z.coerce.number().int().min(2).max(8).default(4),
  nextSeq: z.coerce.number().int().min(1).max(9_999_999).optional(),
  departmentId: z.string().uuid().optional().nullable(),
  isActive: z.boolean().default(true),
});

export const createDocumentSchema = z.object({
  direction: documentDirectionSchema,
  categoryId: z.string().uuid(),
  registryId: z.string().uuid().optional().nullable(),
  confidentiality: documentConfidentialitySchema.default('INTERNAL'),
  ownerDepartmentId: z.string().uuid().optional(),
  titleLo: z.string().trim().min(2).max(255),
  titleEn: z.string().trim().min(2).max(255),
  summaryLo: z.string().trim().max(1000).optional().nullable(),
  summaryEn: z.string().trim().max(1000).optional().nullable(),
  externalRefNumber: z.string().trim().max(120).optional().nullable(),
  externalParty: z.string().trim().max(200).optional().nullable(),
  documentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueAtUtc: z.string().datetime().optional().nullable(),
  metadataKeywords: z.string().trim().max(500).optional().nullable(),
  primaryFileObjectId: z.string().uuid().optional().nullable(),
  changeNote: z.string().trim().max(300).optional().nullable(),
  attachmentFileIds: z.array(z.string().uuid()).max(10).optional(),
  submitForApproval: z.boolean().default(false),
});

export const updateDocumentSchema = z.object({
  titleLo: z.string().trim().min(2).max(255).optional(),
  titleEn: z.string().trim().min(2).max(255).optional(),
  summaryLo: z.string().trim().max(1000).optional().nullable(),
  summaryEn: z.string().trim().max(1000).optional().nullable(),
  confidentiality: documentConfidentialitySchema.optional(),
  externalRefNumber: z.string().trim().max(120).optional().nullable(),
  externalParty: z.string().trim().max(200).optional().nullable(),
  dueAtUtc: z.string().datetime().optional().nullable(),
  metadataKeywords: z.string().trim().max(500).optional().nullable(),
});

export const addDocumentVersionSchema = z.object({
  fileObjectId: z.string().uuid(),
  changeNote: z.string().trim().min(2).max(300),
});

export const addDocumentAttachmentSchema = z.object({
  fileObjectId: z.string().uuid(),
  label: z.string().trim().min(1).max(160),
});

export const routeDocumentSchema = z
  .object({
    toDepartmentIds: z.array(z.string().uuid()).max(20).default([]),
    toEmployeeIds: z.array(z.string().uuid()).max(50).default([]),
    directive: documentRoutingDirectiveSchema.default('FOR_ACTION'),
    note: z.string().trim().max(500).optional().nullable(),
    dueAtUtc: z.string().datetime().optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (val.toDepartmentIds.length === 0 && val.toEmployeeIds.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'At least one target department or employee recipient is required.',
      });
    }
  });

export const acknowledgeDocumentSchema = z.object({
  note: z.string().trim().max(300).optional().nullable(),
});

export const archiveDocumentSchema = z.object({
  archiveCode: z.string().trim().max(64).optional().nullable(),
  retentionYears: z.coerce.number().int().min(1).max(100).optional(),
  physicalLocation: z.string().trim().max(160).optional().nullable(),
});

export const createDocumentQrTokenSchema = z.object({
  ttlHours: z.coerce.number().int().min(1).max(8760).default(72),
});

export const verifyDocumentQrTokenSchema = z.object({
  token: z.string().trim().min(12).max(256),
});

export const documentDashboardQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  departmentId: z.string().uuid().optional(),
  direction: documentDirectionSchema.optional(),
  categoryId: z.string().uuid().optional(),
  categoryCode: z.string().trim().max(48).optional(),
  confidentiality: documentConfidentialitySchema.optional(),
  status: documentStatusSchema.optional(),
  q: z.string().trim().max(160).optional(),
  overdueOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
  sortBy: z.enum(['documentDate', 'registryNumber', 'status', 'createdAt']).default('createdAt'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const documentExportSchema = z.object({
  format: z.enum(['xlsx', 'pdf']).default('xlsx'),
  locale: z.enum(['lo', 'en']).default('lo'),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  departmentId: z.string().uuid().optional(),
  direction: documentDirectionSchema.optional(),
  categoryId: z.string().uuid().optional(),
  confidentiality: documentConfidentialitySchema.optional(),
  status: documentStatusSchema.optional(),
  q: z.string().trim().max(160).optional(),
});

// ============================================================
// Phase 11: Task & Project Management (M06)
// ============================================================

export const projectStatusSchema = z.enum([
  'PLANNING',
  'ACTIVE',
  'ON_HOLD',
  'COMPLETED',
  'CANCELLED',
]);
export const projectMemberRoleSchema = z.enum(['LEAD', 'MEMBER', 'VIEWER']);
export const taskPrioritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
export const taskStatusCategorySchema = z.enum(['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'COMPLETED']);
export const taskDependencyTypeSchema = z.enum([
  'FINISH_TO_START',
  'START_TO_START',
  'FINISH_TO_FINISH',
]);
export const taskRecurrenceRuleSchema = z.enum(['NONE', 'DAILY', 'WEEKLY', 'MONTHLY']);

export const createProjectSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(/^[A-Z0-9_-]+$/i)
    .optional(),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  descriptionLo: z.string().trim().max(1000).optional(),
  descriptionEn: z.string().trim().max(1000).optional(),
  departmentId: z.string().uuid(),
  status: projectStatusSchema.default('ACTIVE'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  targetDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  isRestricted: z.boolean().default(false),
  members: z
    .array(
      z.object({
        employeeId: z.string().uuid(),
        role: projectMemberRoleSchema.default('MEMBER'),
      }),
    )
    .max(100)
    .default([]),
});

export const updateProjectSchema = z.object({
  nameLo: z.string().trim().min(2).max(200).optional(),
  nameEn: z.string().trim().min(2).max(200).optional(),
  descriptionLo: z.string().trim().max(1000).nullable().optional(),
  descriptionEn: z.string().trim().max(1000).nullable().optional(),
  status: projectStatusSchema.optional(),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  targetDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  isRestricted: z.boolean().optional(),
});

export const upsertProjectMembersSchema = z.object({
  members: z
    .array(
      z.object({
        employeeId: z.string().uuid(),
        role: projectMemberRoleSchema.default('MEMBER'),
      }),
    )
    .max(100),
});

export const createTaskStatusSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(/^[A-Z0-9_]+$/),
  nameLo: z.string().trim().min(1).max(120),
  nameEn: z.string().trim().min(1).max(120),
  category: taskStatusCategorySchema,
  colorHex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .default('#0057B8'),
  sortOrder: z.coerce.number().int().min(0).max(999).default(10),
  isDefault: z.boolean().default(false),
});

export const updateTaskStatusSchema = z.object({
  nameLo: z.string().trim().min(1).max(120).optional(),
  nameEn: z.string().trim().min(1).max(120).optional(),
  category: taskStatusCategorySchema.optional(),
  colorHex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export const createTaskSchema = z.object({
  projectId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().optional(),
  linkedDocumentId: z.string().uuid().nullable().optional(),
  statusId: z.string().uuid().optional(),
  titleLo: z.string().trim().min(2).max(255),
  titleEn: z.string().trim().min(2).max(255),
  descriptionLo: z.string().trim().max(2000).optional(),
  descriptionEn: z.string().trim().max(2000).optional(),
  priority: taskPrioritySchema.default('MEDIUM'),
  progressPct: z.coerce.number().int().min(0).max(100).default(0),
  startAtUtc: z.string().datetime().optional(),
  dueAtUtc: z.string().datetime().nullable().optional(),
  recurrenceRule: taskRecurrenceRuleSchema.default('NONE'),
  recurrenceInterval: z.coerce.number().int().min(1).max(365).default(1),
  recurrenceEndDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  assigneeEmployeeIds: z.array(z.string().uuid()).max(50).default([]),
  leadEmployeeId: z.string().uuid().nullable().optional(),
  subtasks: z
    .array(
      z.object({
        titleLo: z.string().trim().min(1).max(255),
        titleEn: z.string().trim().min(1).max(255),
        assigneeEmployeeId: z.string().uuid().nullable().optional(),
      }),
    )
    .max(50)
    .default([]),
});

export const updateTaskSchema = z.object({
  projectId: z.string().uuid().nullable().optional(),
  linkedDocumentId: z.string().uuid().nullable().optional(),
  titleLo: z.string().trim().min(2).max(255).optional(),
  titleEn: z.string().trim().min(2).max(255).optional(),
  descriptionLo: z.string().trim().max(2000).nullable().optional(),
  descriptionEn: z.string().trim().max(2000).nullable().optional(),
  priority: taskPrioritySchema.optional(),
  progressPct: z.coerce.number().int().min(0).max(100).optional(),
  startAtUtc: z.string().datetime().optional(),
  dueAtUtc: z.string().datetime().nullable().optional(),
  recurrenceRule: taskRecurrenceRuleSchema.optional(),
  recurrenceInterval: z.coerce.number().int().min(1).max(365).optional(),
  recurrenceEndDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

export const moveTaskStatusSchema = z.object({
  statusId: z.string().uuid(),
  sortOrder: z.coerce.number().int().min(0).max(10000).optional(),
  progressPct: z.coerce.number().int().min(0).max(100).optional(),
});

export const assignTaskSchema = z.object({
  assignees: z
    .array(
      z.object({
        employeeId: z.string().uuid(),
        isLead: z.boolean().default(false),
      }),
    )
    .max(50),
});

export const createTaskSubtaskSchema = z.object({
  titleLo: z.string().trim().min(1).max(255),
  titleEn: z.string().trim().min(1).max(255),
  assigneeEmployeeId: z.string().uuid().nullable().optional(),
});

export const toggleTaskSubtaskSchema = z.object({
  isCompleted: z.boolean(),
});

export const addTaskDependencySchema = z.object({
  dependsOnTaskId: z.string().uuid(),
  dependencyType: taskDependencyTypeSchema.default('FINISH_TO_START'),
});

export const createTaskCommentSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const addTaskAttachmentSchema = z.object({
  fileObjectId: z.string().uuid(),
  label: z.string().trim().min(1).max(160),
});

export const taskDashboardQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  departmentId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  statusId: z.string().uuid().optional(),
  category: taskStatusCategorySchema.optional(),
  priority: taskPrioritySchema.optional(),
  assigneeEmployeeId: z.string().uuid().optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  overdueOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
  q: z.string().trim().max(160).optional(),
  sortBy: z
    .enum(['dueAtUtc', 'priority', 'progressPct', 'createdAt', 'taskCode'])
    .default('createdAt'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const taskExportSchema = z.object({
  format: z.enum(['xlsx', 'pdf']).default('xlsx'),
  locale: z.enum(['lo', 'en']).default('lo'),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  departmentId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  statusId: z.string().uuid().optional(),
  category: taskStatusCategorySchema.optional(),
  priority: taskPrioritySchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  overdueOnly: z.boolean().optional(),
  q: z.string().trim().max(160).optional(),
});

// ============================================================================
// Phase 14: Meeting and Room Booking (M10) Validation Schemas
// ============================================================================

export const meetingBookingStatusSchema = z.enum([
  'PENDING_APPROVAL',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'REJECTED',
]);

export const meetingModeSchema = z.enum(['IN_PERSON', 'HYBRID', 'VIRTUAL']);
export const meetingRecurrenceRuleSchema = z.enum(['NONE', 'DAILY', 'WEEKLY', 'MONTHLY']);
export const meetingRecurrenceScopeSchema = z.enum(['THIS_ONLY', 'THIS_AND_FOLLOWING', 'ALL']);
export const meetingAttendeeRoleSchema = z.enum(['ORGANIZER', 'REQUIRED', 'OPTIONAL']);
export const meetingRsvpStatusSchema = z.enum(['PENDING', 'ACCEPTED', 'DECLINED', 'TENTATIVE']);
export const meetingMinutesStatusSchema = z.enum(['DRAFT', 'PUBLISHED']);

export const createMeetingRoomSchema = z.object({
  roomCode: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(/^[A-Z0-9_-]+$/i)
    .optional(),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  locationLo: z.string().trim().min(2).max(200),
  locationEn: z.string().trim().min(2).max(200),
  floor: z.string().trim().max(64).nullable().optional(),
  capacity: z.coerce.number().int().min(1).max(2000),
  equipment: z.array(z.string().trim().min(1).max(64)).max(32).default([]),
  descriptionLo: z.string().trim().max(1000).nullable().optional(),
  descriptionEn: z.string().trim().max(1000).nullable().optional(),
  requiresApproval: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export const updateMeetingRoomSchema = z.object({
  nameLo: z.string().trim().min(2).max(200).optional(),
  nameEn: z.string().trim().min(2).max(200).optional(),
  locationLo: z.string().trim().min(2).max(200).optional(),
  locationEn: z.string().trim().min(2).max(200).optional(),
  floor: z.string().trim().max(64).nullable().optional(),
  capacity: z.coerce.number().int().min(1).max(2000).optional(),
  equipment: z.array(z.string().trim().min(1).max(64)).max(32).optional(),
  descriptionLo: z.string().trim().max(1000).nullable().optional(),
  descriptionEn: z.string().trim().max(1000).nullable().optional(),
  requiresApproval: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export const meetingAgendaItemInputSchema = z.object({
  titleLo: z.string().trim().min(1).max(255),
  titleEn: z.string().trim().min(1).max(255),
  durationMinutes: z.coerce.number().int().min(1).max(480).default(15),
  presenterEmployeeId: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const meetingAttendeeInputSchema = z.object({
  employeeId: z.string().uuid(),
  role: meetingAttendeeRoleSchema.default('REQUIRED'),
});

const dateStrSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const timeStrSchema = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/);

export const createMeetingBookingSchema = z
  .object({
    roomId: z.string().uuid(),
    departmentId: z.string().uuid().optional(),
    titleLo: z.string().trim().min(2).max(255),
    titleEn: z.string().trim().min(2).max(255),
    meetingMode: meetingModeSchema.default('IN_PERSON'),
    videoLink: z.string().trim().url().max(500).nullable().optional(),
    dateLocal: dateStrSchema,
    startTimeLocal: timeStrSchema,
    endTimeLocal: timeStrSchema,
    expectedAttendees: z.coerce.number().int().min(1).max(2000).optional(),
    chairpersonEmployeeId: z.string().uuid().nullable().optional(),
    agendaMarkdown: z.string().trim().max(10000).nullable().optional(),
    agendaItems: z.array(meetingAgendaItemInputSchema).max(50).default([]),
    attendees: z.array(meetingAttendeeInputSchema).max(200).default([]),
    recurrenceRule: meetingRecurrenceRuleSchema.default('NONE'),
    recurrenceInterval: z.coerce.number().int().min(1).max(12).default(1),
    recurrenceCount: z.coerce.number().int().min(1).max(52).optional(),
    recurrenceEndDate: dateStrSchema.nullable().optional(),
  })
  .refine((v) => v.endTimeLocal > v.startTimeLocal, {
    message: 'End time must be strictly after start time.',
    path: ['endTimeLocal'],
  });

export const updateMeetingBookingSchema = z
  .object({
    scope: meetingRecurrenceScopeSchema.default('THIS_ONLY'),
    roomId: z.string().uuid().optional(),
    titleLo: z.string().trim().min(2).max(255).optional(),
    titleEn: z.string().trim().min(2).max(255).optional(),
    meetingMode: meetingModeSchema.optional(),
    videoLink: z.string().trim().url().max(500).nullable().optional(),
    dateLocal: dateStrSchema.optional(),
    startTimeLocal: timeStrSchema.optional(),
    endTimeLocal: timeStrSchema.optional(),
    expectedAttendees: z.coerce.number().int().min(1).max(2000).optional(),
    chairpersonEmployeeId: z.string().uuid().nullable().optional(),
    agendaMarkdown: z.string().trim().max(10000).nullable().optional(),
    agendaItems: z.array(meetingAgendaItemInputSchema).max(50).optional(),
    attendees: z.array(meetingAttendeeInputSchema).max(200).optional(),
    status: z.enum(['CONFIRMED', 'IN_PROGRESS', 'COMPLETED']).optional(),
  })
  .refine((v) => !(v.startTimeLocal && v.endTimeLocal && v.endTimeLocal <= v.startTimeLocal), {
    message: 'End time must be strictly after start time.',
    path: ['endTimeLocal'],
  });

export const cancelMeetingBookingSchema = z.object({
  scope: meetingRecurrenceScopeSchema.default('THIS_ONLY'),
  reason: z.string().trim().min(2).max(500),
});

export const respondMeetingRsvpSchema = z.object({
  rsvpStatus: z.enum(['ACCEPTED', 'DECLINED', 'TENTATIVE']),
  rsvpNote: z.string().trim().max(300).nullable().optional(),
});

export const markMeetingAttendanceSchema = z.object({
  attendances: z
    .array(
      z.object({
        employeeId: z.string().uuid(),
        attended: z.boolean(),
      }),
    )
    .min(1)
    .max(200),
});

export const upsertMeetingMinutesSchema = z.object({
  summaryLo: z.string().trim().max(20000).nullable().optional(),
  summaryEn: z.string().trim().max(20000).nullable().optional(),
  decisions: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  publish: z.boolean().default(false),
});

export const addMeetingAttachmentSchema = z.object({
  fileObjectId: z.string().uuid(),
  label: z.string().trim().min(1).max(160),
});

export const addMeetingActionItemSchema = z.object({
  titleLo: z.string().trim().min(2).max(255),
  titleEn: z.string().trim().min(2).max(255),
  descriptionLo: z.string().trim().max(2000).nullable().optional(),
  descriptionEn: z.string().trim().max(2000).nullable().optional(),
  assigneeEmployeeId: z.string().uuid().nullable().optional(),
  dueDate: dateStrSchema.nullable().optional(),
  priority: taskPrioritySchema.default('MEDIUM'),
  createLinkedTask: z.boolean().default(true),
  projectId: z.string().uuid().nullable().optional(),
});

export const meetingAvailabilityQuerySchema = z.object({
  roomId: z.string().uuid().optional(),
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  minCapacity: z.coerce.number().int().min(1).optional(),
  equipment: z.string().trim().max(64).optional(),
});

export const meetingDashboardQuerySchema = z.object({
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  departmentId: z.string().uuid().optional(),
  roomId: z.string().uuid().optional(),
  status: meetingBookingStatusSchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  q: z.string().trim().max(160).optional(),
  sortBy: z
    .enum(['startAtUtc', 'bookingCode', 'createdAt', 'expectedAttendees', 'status'])
    .default('startAtUtc'),
  sortDir: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const meetingExportSchema = z.object({
  format: z.enum(['xlsx', 'pdf']).default('xlsx'),
  locale: z.enum(['lo', 'en']).default('lo'),
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  departmentId: z.string().uuid().optional(),
  roomId: z.string().uuid().optional(),
  status: meetingBookingStatusSchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  q: z.string().trim().max(160).optional(),
});

// ============================================================================
// Phase 16: Employee Self-Service Portal (M12) Validation Schemas
// ============================================================================

export const essProfileChangeFieldSchema = z.enum([
  'PERSONAL_PHONE',
  'WORK_PHONE',
  'ADDRESS_LO',
  'ADDRESS_EN',
  'DATE_OF_BIRTH',
  'NATIONAL_ID',
  'EMERGENCY_CONTACT',
  'HR_RECORD_CORRECTION',
]);

export const essProfileChangeStatusSchema = z.enum([
  'PENDING',
  'RETURNED',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
]);

export const essProposedContactSchema = z.object({
  contactName: z.string().trim().min(2).max(160),
  relationshipLo: z.string().trim().min(1).max(120),
  relationshipEn: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(6).max(48),
  alternatePhone: z.string().trim().max(48).nullable().optional(),
  email: z.string().trim().email().max(180).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  isEmergency: z.boolean().default(true),
  isPrimary: z.boolean().default(false),
});

export const createEssProfileChangeRequestSchema = z
  .object({
    employeeId: z.string().uuid().optional(),
    fieldType: essProfileChangeFieldSchema,
    proposedValueLo: z.string().trim().max(500).nullable().optional(),
    proposedValueEn: z.string().trim().max(500).nullable().optional(),
    proposedContact: essProposedContactSchema.nullable().optional(),
    reason: z.string().trim().min(4).max(500),
    attachmentFileId: z.string().uuid().nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.fieldType === 'EMERGENCY_CONTACT') {
      if (!val.proposedContact) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Emergency contact details are required for EMERGENCY_CONTACT requests.',
          path: ['proposedContact'],
        });
      }
      return;
    }
    const vLo = val.proposedValueLo?.trim() ?? '';
    const vEn = val.proposedValueEn?.trim() ?? '';
    if (!vLo && !vEn) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A proposed correction value is required.',
        path: ['proposedValueEn'],
      });
    }
    if (val.fieldType === 'DATE_OF_BIRTH') {
      const candidate = vEn || vLo;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'DATE_OF_BIRTH must use YYYY-MM-DD format.',
          path: ['proposedValueEn'],
        });
      }
    }
  });

export const reviewEssProfileChangeRequestSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED', 'RETURNED']),
  reviewNote: z.string().trim().min(2).max(500),
});

export const updateUserPreferenceSchema = z.object({
  preferredLocale: z.enum(['lo', 'en']).optional(),
  preferredTheme: z.enum(['light', 'dark']).optional(),
  defaultEssTab: z.string().trim().max(64).nullable().optional(),
  emailNotifications: z.boolean().optional(),
  inAppNotifications: z.boolean().optional(),
});

export const essDashboardQuerySchema = z.object({
  employeeId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  sourceModule: moduleCodeSchema.optional(),
  q: z.string().trim().max(160).optional(),
  sortBy: z.enum(['dateLocal', 'sourceModule', 'referenceCode', 'status']).default('dateLocal'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const essExportSchema = z.object({
  employeeId: z.string().uuid().optional(),
  format: z.enum(['xlsx', 'pdf']).default('xlsx'),
  locale: z.enum(['lo', 'en']).default('lo'),
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  sourceModule: moduleCodeSchema.optional(),
  q: z.string().trim().max(160).optional(),
});

// ============================================================================
// Phase 17: Enterprise Master Dashboard (M01) Validation Schemas
// ============================================================================

export const masterDashboardVariantSchema = z.enum([
  'EXECUTIVE',
  'DEPT_HEAD',
  'HR',
  'IT_HEALTH',
  'PERSONAL',
]);

export const masterDatePresetSchema = z.enum([
  'TODAY',
  'THIS_WEEK',
  'THIS_MONTH',
  'THIS_QUARTER',
  'THIS_YEAR',
  'CUSTOM',
]);

export const masterDashboardQuerySchema = z.object({
  variant: masterDashboardVariantSchema.optional(),
  periodPreset: masterDatePresetSchema.optional(),
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  departmentId: z.string().uuid().optional(),
  crossFilterKey: z.string().trim().max(64).optional(),
  crossFilterValue: z.string().trim().max(128).optional(),
  q: z.string().trim().max(160).optional(),
  sortBy: z
    .enum(['dateLocal', 'sourceModule', 'referenceCode', 'status', 'severity'])
    .default('dateLocal'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const masterDashboardExportSchema = z.object({
  variant: masterDashboardVariantSchema.optional(),
  periodPreset: masterDatePresetSchema.optional(),
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  departmentId: z.string().uuid().optional(),
  crossFilterKey: z.string().trim().max(64).optional(),
  crossFilterValue: z.string().trim().max(128).optional(),
  q: z.string().trim().max(160).optional(),
  format: z.enum(['xlsx', 'pdf']).default('xlsx'),
  locale: z.enum(['lo', 'en']).default('lo'),
});

// ============================================================================
// Phase 18: Reports and Analytics Center (M13) Validation Schemas
// ============================================================================

export const reportFormatSchema = z.enum(['XLSX', 'PDF']);
export const reportJobStatusSchema = z.enum(['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED']);
export const reportScheduleFrequencySchema = z.enum(['DAILY', 'WEEKLY', 'MONTHLY']);
export const timeHmSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:mm 24h time format');

export const reportsDashboardQuerySchema = z.object({
  jobStatus: reportJobStatusSchema.optional(),
  templateCode: z.string().trim().max(64).optional(),
  q: z.string().trim().max(160).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(15),
});

export const reportPreviewQuerySchema = z.object({
  templateCode: z.string().trim().min(2).max(64),
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  departmentId: z.string().uuid().optional(),
  columns: z.array(z.string().trim().min(1).max(64)).max(30).optional(),
  groupBy: z.string().trim().max(64).optional().nullable(),
  sortBy: z.string().trim().max(64).optional(),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  q: z.string().trim().max(160).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const reportRunSchema = z.object({
  templateCode: z.string().trim().min(2).max(64),
  format: reportFormatSchema.default('XLSX'),
  locale: z.enum(['lo', 'en']).default('lo'),
  mode: z.enum(['SYNC', 'BACKGROUND', 'AUTO']).default('AUTO'),
  from: dateStrSchema.optional(),
  to: dateStrSchema.optional(),
  departmentId: z.string().uuid().optional(),
  columns: z.array(z.string().trim().min(1).max(64)).max(30).optional(),
  groupBy: z.string().trim().max(64).optional().nullable(),
  sortBy: z.string().trim().max(64).optional(),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  q: z.string().trim().max(160).optional(),
});

export const createReportScheduleSchema = z
  .object({
    templateCode: z.string().trim().min(2).max(64),
    titleLo: z.string().trim().min(2).max(200),
    titleEn: z.string().trim().min(2).max(200),
    frequency: reportScheduleFrequencySchema,
    dayOfWeek: z.coerce.number().int().min(0).max(6).optional().nullable(),
    dayOfMonth: z.coerce.number().int().min(1).max(28).optional().nullable(),
    timeLocal: timeHmSchema.default('08:00'),
    format: reportFormatSchema.default('XLSX'),
    locale: z.enum(['lo', 'en']).default('lo'),
    departmentId: z.string().uuid().optional().nullable(),
    columns: z.array(z.string().trim().min(1).max(64)).max(30).optional(),
    groupBy: z.string().trim().max(64).optional().nullable(),
    sortBy: z.string().trim().max(64).optional().nullable(),
    sortDir: z.enum(['asc', 'desc']).default('desc'),
    q: z.string().trim().max(160).optional(),
    recipientUserIds: z.array(z.string().uuid()).min(1).max(50),
  })
  .superRefine((val, ctx) => {
    if (val.frequency === 'WEEKLY' && (val.dayOfWeek === null || val.dayOfWeek === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dayOfWeek'],
        message: 'dayOfWeek (0-6) is required for WEEKLY schedules',
      });
    }
    if (val.frequency === 'MONTHLY' && (val.dayOfMonth === null || val.dayOfMonth === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dayOfMonth'],
        message: 'dayOfMonth (1-28) is required for MONTHLY schedules',
      });
    }
  });

export const updateReportScheduleSchema = z.object({
  titleLo: z.string().trim().min(2).max(200).optional(),
  titleEn: z.string().trim().min(2).max(200).optional(),
  frequency: reportScheduleFrequencySchema.optional(),
  dayOfWeek: z.coerce.number().int().min(0).max(6).optional().nullable(),
  dayOfMonth: z.coerce.number().int().min(1).max(28).optional().nullable(),
  timeLocal: timeHmSchema.optional(),
  format: reportFormatSchema.optional(),
  locale: z.enum(['lo', 'en']).optional(),
  isActive: z.boolean().optional(),
  recipientUserIds: z.array(z.string().uuid()).min(1).max(50).optional(),
});

// ============================================================================
// Phase 19: Security, Audit Source Filtering, Backup Policy & Drill Schemas
// ============================================================================

export const securityAuditQuerySchema = dashboardQuerySchema.extend({
  sourceFilter: z.enum(['ALL', 'SECURITY_EVENT', 'AUDIT_LOG']).default('ALL'),
});

export const backupTriggerSchema = z.object({
  triggerType: z.enum(['MANUAL', 'RESTORE_DRILL']).default('MANUAL'),
});

export const updateBackupPolicySchema = z.object({
  cronExpression: z.string().trim().min(5).max(64).optional(),
  retentionDays: z.coerce.number().int().min(7).max(3650).optional(),
  isEnabled: z.boolean().optional(),
});

// ============================================================================
// Phase 20: Deployment, Maintenance Mode & Production Bootstrap Schemas
// ============================================================================

export const updateMaintenanceModeSchema = z.object({
  enabled: z.boolean(),
  noticeLo: z.string().trim().min(2).max(500).optional(),
  noticeEn: z.string().trim().min(2).max(500).optional(),
  scheduledStartAtUtc: z.string().datetime().nullable().optional(),
  estimatedEndAtUtc: z.string().datetime().nullable().optional(),
});

export const prodBootstrapAdminSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/),
  email: z.string().trim().email().max(180),
  displayNameLo: z.string().trim().min(2).max(200).default('ຜູ້ດູແລລະບົບສູງສຸດ (Production)'),
  displayNameEn: z.string().trim().min(2).max(200).default('Production Super Administrator'),
  password: passwordPolicySchema.optional(),
});

// ============================================================================
// Phase 13: Vehicle Management (M09) Validation Schemas
// ============================================================================

export const vehicleTypeSchema = z.enum(['SEDAN', 'SUV', 'PICKUP', 'VAN', 'MINIBUS', 'TRUCK']);
export const vehicleFuelTypeSchema = z.enum(['GASOLINE', 'DIESEL', 'HYBRID', 'ELECTRIC']);
export const vehicleStatusSchema = z.enum(['AVAILABLE', 'IN_USE', 'MAINTENANCE', 'INACTIVE']);
export const vehicleBookingStatusSchema = z.enum([
  'DRAFT',
  'PENDING_APPROVAL',
  'RETURNED',
  'APPROVED',
  'DISPATCHED',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
]);
export const vehicleMaintenanceTypeSchema = z.enum([
  'ROUTINE_SERVICE',
  'REPAIR',
  'TIRE_BATTERY',
  'INSPECTION',
  'INSURANCE_RENEWAL',
  'OTHER',
]);
export const vehicleMaintenanceStatusSchema = z.enum([
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
]);

export const createVehicleSchema = z.object({
  vehicleCode: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Za-z0-9._-]+$/),
  plateNumber: z.string().trim().min(2).max(32),
  make: z.string().trim().min(1).max(80),
  model: z.string().trim().min(1).max(120),
  year: z.coerce.number().int().min(1980).max(2100).optional().nullable(),
  colorLo: z.string().trim().max(64).optional().nullable(),
  colorEn: z.string().trim().max(64).optional().nullable(),
  vehicleType: vehicleTypeSchema.default('SUV'),
  fuelType: vehicleFuelTypeSchema.default('DIESEL'),
  capacitySeats: z.coerce.number().int().min(1).max(60).default(5),
  departmentId: z.string().uuid().optional().nullable(),
  odometerKm: z.coerce.number().int().min(0).max(5_000_000).default(0),
  registrationExpiryDate: isoDateOnlySchema.optional().nullable(),
  insuranceExpiryDate: isoDateOnlySchema.optional().nullable(),
  inspectionExpiryDate: isoDateOnlySchema.optional().nullable(),
  nextMaintenanceDate: isoDateOnlySchema.optional().nullable(),
  nextMaintenanceKm: z.coerce.number().int().min(0).max(5_000_000).optional().nullable(),
  status: vehicleStatusSchema.default('AVAILABLE'),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const updateVehicleSchema = createVehicleSchema.partial();

export const createDriverSchema = z.object({
  driverCode: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Za-z0-9._-]+$/),
  employeeId: z.string().uuid(),
  licenseNumber: z.string().trim().min(3).max(64),
  licenseCategory: z.string().trim().min(1).max(24).default('B'),
  licenseExpiryDate: isoDateOnlySchema,
  isAvailable: z.boolean().default(true),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const updateDriverSchema = z.object({
  licenseNumber: z.string().trim().min(3).max(64).optional(),
  licenseCategory: z.string().trim().min(1).max(24).optional(),
  licenseExpiryDate: isoDateOnlySchema.optional(),
  isAvailable: z.boolean().optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const createVehicleBookingSchema = z
  .object({
    departmentId: z.string().uuid().optional(),
    vehicleId: z.string().uuid().optional().nullable(),
    driverId: z.string().uuid().optional().nullable(),
    purposeLo: z.string().trim().min(2).max(300),
    purposeEn: z.string().trim().min(2).max(300),
    destinationLo: z.string().trim().min(2).max(300),
    destinationEn: z.string().trim().min(2).max(300),
    passengerCount: z.coerce.number().int().min(1).max(60).default(1),
    requiresDriver: z.boolean().default(true),
    departureAtUtc: z.string().datetime(),
    returnAtUtc: z.string().datetime(),
    notes: z.string().trim().max(500).optional().nullable(),
    submitForApproval: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (Date.parse(val.returnAtUtc) <= Date.parse(val.departureAtUtc)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['returnAtUtc'],
        message: 'Return timestamp must be strictly after departure timestamp',
      });
    }
  });

export const updateVehicleBookingSchema = z
  .object({
    vehicleId: z.string().uuid().optional().nullable(),
    driverId: z.string().uuid().optional().nullable(),
    purposeLo: z.string().trim().min(2).max(300).optional(),
    purposeEn: z.string().trim().min(2).max(300).optional(),
    destinationLo: z.string().trim().min(2).max(300).optional(),
    destinationEn: z.string().trim().min(2).max(300).optional(),
    passengerCount: z.coerce.number().int().min(1).max(60).optional(),
    requiresDriver: z.boolean().optional(),
    departureAtUtc: z.string().datetime().optional(),
    returnAtUtc: z.string().datetime().optional(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (val.departureAtUtc && val.returnAtUtc) {
      if (Date.parse(val.returnAtUtc) <= Date.parse(val.departureAtUtc)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['returnAtUtc'],
          message: 'Return timestamp must be strictly after departure timestamp',
        });
      }
    }
  });

export const assignVehicleBookingSchema = z.object({
  vehicleId: z.string().uuid(),
  driverId: z.string().uuid().optional().nullable(),
});

export const cancelVehicleBookingSchema = z.object({
  reason: z.string().trim().min(2).max(500),
});

export const dispatchVehicleBookingSchema = z.object({
  vehicleId: z.string().uuid().optional(),
  driverId: z.string().uuid().optional().nullable(),
  startOdometerKm: z.coerce.number().int().min(0).max(5_000_000),
  actualDepartureAtUtc: z.string().datetime().optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const returnVehicleBookingSchema = z.object({
  endOdometerKm: z.coerce.number().int().min(0).max(5_000_000),
  actualReturnAtUtc: z.string().datetime().optional(),
  conditionNotes: z.string().trim().max(500).optional().nullable(),
  flagForMaintenance: z.boolean().default(false),
  fuelRefill: z
    .object({
      odometerKm: z.coerce.number().int().min(0).max(5_000_000),
      liters: z.coerce.number().positive().max(2000),
      unitPrice: z.coerce.number().min(0).max(1_000_000),
      stationName: z.string().trim().max(160).optional().nullable(),
      receiptFileId: z.string().uuid().optional().nullable(),
    })
    .optional()
    .nullable(),
});

export const createFuelLogSchema = z.object({
  vehicleId: z.string().uuid(),
  vehicleRequestId: z.string().uuid().optional().nullable(),
  tripLogId: z.string().uuid().optional().nullable(),
  driverId: z.string().uuid().optional().nullable(),
  fueledAtUtc: z.string().datetime().optional(),
  odometerKm: z.coerce.number().int().min(0).max(5_000_000),
  liters: z.coerce.number().positive().max(2000),
  unitPrice: z.coerce.number().min(0).max(1_000_000),
  fuelType: vehicleFuelTypeSchema.optional(),
  stationName: z.string().trim().max(160).optional().nullable(),
  receiptFileId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const createMaintenanceLogSchema = z
  .object({
    vehicleId: z.string().uuid(),
    maintenanceType: vehicleMaintenanceTypeSchema,
    status: vehicleMaintenanceStatusSchema.default('SCHEDULED'),
    scheduledDateLocal: isoDateOnlySchema,
    completedDateLocal: isoDateOnlySchema.optional().nullable(),
    vendorName: z.string().trim().max(160).optional().nullable(),
    descriptionLo: z.string().trim().min(2).max(500),
    descriptionEn: z.string().trim().min(2).max(500),
    odometerKm: z.coerce.number().int().min(0).max(5_000_000).default(0),
    nextServiceKm: z.coerce.number().int().min(0).max(5_000_000).optional().nullable(),
    nextServiceDateLocal: isoDateOnlySchema.optional().nullable(),
    costAmount: z.coerce.number().min(0).max(1_000_000_000).default(0),
    receiptFileId: z.string().uuid().optional().nullable(),
    putVehicleInMaintenance: z.boolean().default(false),
  })
  .superRefine((val, ctx) => {
    if (
      val.nextServiceKm !== null &&
      val.nextServiceKm !== undefined &&
      val.nextServiceKm < val.odometerKm
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['nextServiceKm'],
        message: 'Next service odometer must be >= current odometer reading',
      });
    }
  });

export const updateMaintenanceLogSchema = z.object({
  status: vehicleMaintenanceStatusSchema.optional(),
  completedDateLocal: isoDateOnlySchema.optional().nullable(),
  vendorName: z.string().trim().max(160).optional().nullable(),
  descriptionLo: z.string().trim().min(2).max(500).optional(),
  descriptionEn: z.string().trim().min(2).max(500).optional(),
  odometerKm: z.coerce.number().int().min(0).max(5_000_000).optional(),
  nextServiceKm: z.coerce.number().int().min(0).max(5_000_000).optional().nullable(),
  nextServiceDateLocal: isoDateOnlySchema.optional().nullable(),
  costAmount: z.coerce.number().min(0).max(1_000_000_000).optional(),
  receiptFileId: z.string().uuid().optional().nullable(),
});

export const vehicleDashboardQuerySchema = z.object({
  from: isoDateOnlySchema.optional(),
  to: isoDateOnlySchema.optional(),
  departmentId: z.string().uuid().optional(),
  vehicleId: z.string().uuid().optional(),
  status: vehicleBookingStatusSchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  search: z.string().trim().max(100).optional(),
  crossFilterKey: z.string().trim().max(48).optional(),
  crossFilterValue: z.string().trim().max(64).optional(),
  sortBy: z
    .enum(['departureAtUtc', 'requestCode', 'status', 'createdAt'])
    .default('departureAtUtc'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const vehicleAvailabilityQuerySchema = z.object({
  from: isoDateOnlySchema,
  to: isoDateOnlySchema,
  vehicleId: z.string().uuid().optional(),
});

export const vehicleExportSchema = z.object({
  format: z.enum(['xlsx', 'pdf']),
  locale: z.enum(['lo', 'en']).default('lo'),
  from: isoDateOnlySchema.optional(),
  to: isoDateOnlySchema.optional(),
  departmentId: z.string().uuid().optional(),
  vehicleId: z.string().uuid().optional(),
  status: vehicleBookingStatusSchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  search: z.string().trim().max(100).optional(),
});

// ============================================================================
// Phase B: Leave Management (M04) & HR KPI / Performance Evaluation (M02)
// ============================================================================

export const leaveAccrualModeSchema = z.enum(['UPFRONT_ANNUAL', 'MONTHLY_PRO_RATA', 'UNLIMITED']);
export const leavePortionSchema = z.enum(['FULL', 'AM', 'PM']);
export const leaveRequestStatusSchema = z.enum([
  'DRAFT',
  'PENDING_APPROVAL',
  'RETURNED',
  'APPROVED',
  'CANCELLATION_PENDING',
  'REJECTED',
  'CANCELLED',
]);

export const createLeaveTypeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_]+$/),
  nameLo: z.string().trim().min(2).max(160),
  nameEn: z.string().trim().min(2).max(160),
  descriptionLo: z.string().trim().max(500).optional().nullable(),
  descriptionEn: z.string().trim().max(500).optional().nullable(),
  isPaid: z.boolean().default(true),
  allowHalfDay: z.boolean().default(true),
  isDeductible: z.boolean().default(true),
  requiresAttachment: z.boolean().default(false),
  attachmentRequiredAfterDays: z.coerce.number().int().min(1).max(365).optional().nullable(),
  defaultAnnualQuotaDays: z.coerce.number().min(0).max(365).default(0),
  maxCarryoverDays: z.coerce.number().min(0).max(180).default(0),
  accrualMode: leaveAccrualModeSchema.default('UPFRONT_ANNUAL'),
  minAdvanceDays: z.coerce.number().int().min(0).max(90).default(0),
  sortOrder: z.coerce.number().int().min(0).max(999).default(10),
  isPlaceholder: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export const updateLeaveTypeSchema = createLeaveTypeSchema.omit({ code: true }).partial();

export const createLeavePolicySchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(48)
    .regex(/^[A-Z0-9_-]+$/),
  leaveTypeId: z.string().uuid(),
  departmentId: z.string().uuid().optional().nullable(),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  annualQuotaDays: z.coerce.number().min(0).max(365),
  accrualMode: leaveAccrualModeSchema.default('UPFRONT_ANNUAL'),
  maxCarryoverDays: z.coerce.number().min(0).max(180).default(0),
  minTenureMonths: z.coerce.number().int().min(0).max(600).default(0),
  requiresAttachmentAfterDays: z.coerce.number().int().min(1).max(365).optional().nullable(),
  effectiveFromYear: z.coerce.number().int().min(2020).max(2100).default(2026),
  carryoverExpiryMonth: z.coerce.number().int().min(1).max(12).optional().nullable(),
  carryoverExpiryDay: z.coerce.number().int().min(1).max(31).optional().nullable(),
  entitlementExpiresOn: isoDateOnlySchema.optional().nullable(),
  isPlaceholder: z.boolean().default(true),
  isApprovedPolicy: z.boolean().default(false),
  isActive: z.boolean().default(false),
});

export const updateLeavePolicySchema = createLeavePolicySchema
  .omit({ code: true, leaveTypeId: true })
  .partial();

export const createLeaveEntitlementSchema = z
  .object({
    employeeId: z.string().uuid(),
    leaveTypeId: z.string().uuid(),
    leavePolicyId: z.string().uuid().optional().nullable(),
    year: z.coerce.number().int().min(2020).max(2100).default(2026),
    entitledDays: z.coerce.number().min(0).max(365),
    carriedOverDays: z.coerce.number().min(0).max(180).default(0),
    validFromLocal: isoDateOnlySchema,
    expiresAtLocal: isoDateOnlySchema.optional().nullable(),
    note: z.string().trim().max(400).optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (val.expiresAtLocal && val.expiresAtLocal < val.validFromLocal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expiresAtLocal'],
        message: 'Expiration date must be on or after valid-from date',
      });
    }
  });

export const expireLeaveEntitlementsSchema = z.object({
  asOfDateLocal: isoDateOnlySchema.optional(),
  year: z.coerce.number().int().min(2020).max(2100).optional(),
});

export const createHolidayCalendarSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/),
  year: z.coerce.number().int().min(2020).max(2100),
  nameLo: z.string().trim().min(2).max(200),
  nameEn: z.string().trim().min(2).max(200),
  departmentId: z.string().uuid().optional().nullable(),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

export const adjustLeaveBalanceSchema = z.object({
  employeeId: z.string().uuid(),
  leaveTypeId: z.string().uuid(),
  year: z.coerce.number().int().min(2020).max(2100).default(2026),
  deltaDays: z.coerce
    .number()
    .min(-365)
    .max(365)
    .refine((v) => v !== 0, {
      message: 'Adjustment delta days cannot be zero',
    }),
  reason: z.string().trim().min(3).max(400),
});

export const initLeaveBalancesSchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100).default(2026),
  departmentId: z.string().uuid().optional().nullable(),
});

export const createLeaveRequestSchema = z
  .object({
    employeeId: z.string().uuid().optional(),
    leaveTypeId: z.string().uuid(),
    startDateLocal: isoDateOnlySchema,
    endDateLocal: isoDateOnlySchema,
    startPortion: leavePortionSchema.default('FULL'),
    endPortion: leavePortionSchema.default('FULL'),
    reasonLo: z.string().trim().min(3).max(500),
    reasonEn: z.string().trim().min(3).max(500).optional(),
    delegateEmployeeId: z.string().uuid().optional().nullable(),
    handoverNotes: z.string().trim().max(1000).optional().nullable(),
    attachmentFileIds: z.array(z.string().uuid()).max(10).default([]),
    submitNow: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (val.endDateLocal < val.startDateLocal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDateLocal'],
        message: 'End date must be on or after start date',
      });
    }
    if (
      val.startDateLocal === val.endDateLocal &&
      val.startPortion !== 'FULL' &&
      val.endPortion !== 'FULL' &&
      val.startPortion !== val.endPortion
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endPortion'],
        message: 'Single-day half-day leave must share AM or PM portion (or use FULL)',
      });
    }
  });

export const updateLeaveRequestSchema = z
  .object({
    leaveTypeId: z.string().uuid().optional(),
    startDateLocal: isoDateOnlySchema.optional(),
    endDateLocal: isoDateOnlySchema.optional(),
    startPortion: leavePortionSchema.optional(),
    endPortion: leavePortionSchema.optional(),
    reasonLo: z.string().trim().min(3).max(500).optional(),
    reasonEn: z.string().trim().min(3).max(500).optional(),
    delegateEmployeeId: z.string().uuid().optional().nullable(),
    handoverNotes: z.string().trim().max(1000).optional().nullable(),
    attachmentFileIds: z.array(z.string().uuid()).max(10).optional(),
    submitNow: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.startDateLocal && val.endDateLocal && val.endDateLocal < val.startDateLocal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDateLocal'],
        message: 'End date must be on or after start date',
      });
    }
  });

export const leaveDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'RETURN']),
  comment: z.string().trim().max(500).optional().nullable(),
});

export const cancelLeaveRequestSchema = z.object({
  reason: z.string().trim().min(2).max(400),
});

export const leaveDashboardQuerySchema = z.object({
  from: isoDateOnlySchema.optional(),
  to: isoDateOnlySchema.optional(),
  year: z.coerce.number().int().min(2020).max(2100).optional(),
  departmentId: z.string().uuid().optional(),
  leaveTypeId: z.string().uuid().optional(),
  status: leaveRequestStatusSchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  search: z.string().trim().max(100).optional(),
  crossFilterKey: z.string().trim().max(48).optional(),
  crossFilterValue: z.string().trim().max(64).optional(),
  sortBy: z
    .enum(['startDateLocal', 'requestCode', 'totalDays', 'status', 'createdAt'])
    .default('createdAt'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const leaveCalendarQuerySchema = z.object({
  from: isoDateOnlySchema,
  to: isoDateOnlySchema,
  departmentId: z.string().uuid().optional(),
  leaveTypeId: z.string().uuid().optional(),
});

export const leaveExportSchema = z.object({
  format: z.enum(['xlsx', 'pdf']),
  locale: z.enum(['lo', 'en']).default('lo'),
  from: isoDateOnlySchema.optional(),
  to: isoDateOnlySchema.optional(),
  departmentId: z.string().uuid().optional(),
  leaveTypeId: z.string().uuid().optional(),
  status: leaveRequestStatusSchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  search: z.string().trim().max(100).optional(),
});

export const kpiCycleStatusSchema = z.enum(['DRAFT', 'OPEN', 'REVIEWING', 'CLOSED', 'ARCHIVED']);
export const employeeKpiReviewStatusSchema = z.enum([
  'DRAFT',
  'SELF_SUBMITTED',
  'MANAGER_REVIEWED',
  'PENDING_APPROVAL',
  'COMPLETED',
  'CANCELLED',
]);
export const kpiMetricCategorySchema = z.enum([
  'OPERATIONAL',
  'STRATEGIC',
  'COMPLIANCE',
  'ATTENDANCE_QUALITY',
  'DEVELOPMENT',
]);

export const createKpiCycleSchema = z
  .object({
    cycleCode: z
      .string()
      .trim()
      .min(3)
      .max(32)
      .regex(/^[A-Z0-9_-]+$/),
    year: z.coerce.number().int().min(2020).max(2100),
    nameLo: z.string().trim().min(2).max(200),
    nameEn: z.string().trim().min(2).max(200),
    startDateLocal: isoDateOnlySchema,
    endDateLocal: isoDateOnlySchema,
    status: kpiCycleStatusSchema.default('OPEN'),
    departmentId: z.string().uuid().optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (val.endDateLocal < val.startDateLocal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDateLocal'],
        message: 'KPI cycle end date must be on or after start date',
      });
    }
  });

export const updateKpiCycleSchema = z.object({
  nameLo: z.string().trim().min(2).max(200).optional(),
  nameEn: z.string().trim().min(2).max(200).optional(),
  startDateLocal: isoDateOnlySchema.optional(),
  endDateLocal: isoDateOnlySchema.optional(),
  status: kpiCycleStatusSchema.optional(),
});

export const createKpiMetricTemplateSchema = z.object({
  cycleId: z.string().uuid(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(/^[A-Z0-9_-]+$/),
  titleLo: z.string().trim().min(2).max(200),
  titleEn: z.string().trim().min(2).max(200),
  descriptionLo: z.string().trim().max(500).optional().nullable(),
  descriptionEn: z.string().trim().max(500).optional().nullable(),
  category: kpiMetricCategorySchema.default('OPERATIONAL'),
  weightPct: z.coerce.number().positive().max(100),
  targetValue: z.coerce.number().min(0).max(1_000_000),
  unitLabel: z.string().trim().min(1).max(48).default('%'),
  departmentId: z.string().uuid().optional().nullable(),
});

export const updateKpiMetricTemplateSchema = createKpiMetricTemplateSchema
  .omit({ cycleId: true, code: true })
  .partial();

export const kpiEvaluationItemInputSchema = z.object({
  templateId: z.string().uuid().optional().nullable(),
  titleLo: z.string().trim().min(2).max(200),
  titleEn: z.string().trim().min(2).max(200),
  category: kpiMetricCategorySchema.default('OPERATIONAL'),
  weightPct: z.coerce.number().positive().max(100),
  targetValue: z.coerce.number().min(0).max(1_000_000),
  unitLabel: z.string().trim().min(1).max(48).default('%'),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const createKpiEvaluationSchema = z
  .object({
    cycleId: z.string().uuid(),
    employeeId: z.string().uuid(),
    reviewerEmployeeId: z.string().uuid().optional().nullable(),
    items: z.array(kpiEvaluationItemInputSchema).min(1).max(25).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.items && val.items.length > 0) {
      const sumWeights = val.items.reduce((acc, item) => acc + item.weightPct, 0);
      if (sumWeights > 100.01) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['items'],
          message: 'Total KPI metric weights cannot exceed 100%',
        });
      }
    }
  });

export const submitKpiSelfAssessmentSchema = z.object({
  employeeComment: z.string().trim().max(1000).optional().nullable(),
  submitForReview: z.boolean().default(true),
  items: z
    .array(
      z.object({
        id: z.string().uuid(),
        selfActualValue: z.coerce.number().min(0).max(1_000_000).optional().nullable(),
        selfScore: z.coerce.number().min(0).max(100),
        notes: z.string().trim().max(500).optional().nullable(),
      }),
    )
    .min(1),
});

export const submitKpiManagerReviewSchema = z.object({
  managerComment: z.string().trim().max(1000).optional().nullable(),
  hrComment: z.string().trim().max(1000).optional().nullable(),
  submitForApproval: z.boolean().default(true),
  items: z
    .array(
      z.object({
        id: z.string().uuid(),
        managerActualValue: z.coerce.number().min(0).max(1_000_000).optional().nullable(),
        managerScore: z.coerce.number().min(0).max(100),
        notes: z.string().trim().max(500).optional().nullable(),
      }),
    )
    .min(1),
});

export const kpiDashboardQuerySchema = z.object({
  cycleId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  status: employeeKpiReviewStatusSchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  search: z.string().trim().max(100).optional(),
  crossFilterKey: z.string().trim().max(48).optional(),
  crossFilterValue: z.string().trim().max(64).optional(),
  sortBy: z.enum(['evaluationCode', 'finalTotalScore', 'status', 'createdAt']).default('createdAt'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const kpiExportSchema = z.object({
  format: z.enum(['xlsx', 'pdf']),
  locale: z.enum(['lo', 'en']).default('lo'),
  cycleId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  status: employeeKpiReviewStatusSchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  search: z.string().trim().max(100).optional(),
});

const hhmmRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

export const overtimeRequestStatusSchema = z.enum([
  'DRAFT',
  'PENDING_APPROVAL',
  'RETURNED',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
]);

export const overtimeCategorySchema = z.enum([
  'WEEKDAY_AFTER_SHIFT',
  'WEEKEND_OFF_DAY',
  'PUBLIC_HOLIDAY',
  'UNSPECIFIED',
]);

export const createOvertimeRequestSchema = z
  .object({
    employeeId: z.string().uuid().optional(),
    overtimeDateLocal: isoDateOnlySchema,
    startTimeLocal: z.string().trim().regex(hhmmRegex),
    endTimeLocal: z.string().trim().regex(hhmmRegex),
    category: overtimeCategorySchema.default('UNSPECIFIED'),
    reasonLo: z.string().trim().min(3).max(500),
    reasonEn: z.string().trim().min(3).max(500).optional(),
    submitNow: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    if (val.endTimeLocal <= val.startTimeLocal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTimeLocal'],
        message: 'Overtime end time must be strictly after start time on the same calendar date',
      });
    }
  });

export const updateOvertimeRequestSchema = z
  .object({
    overtimeDateLocal: isoDateOnlySchema.optional(),
    startTimeLocal: z.string().trim().regex(hhmmRegex).optional(),
    endTimeLocal: z.string().trim().regex(hhmmRegex).optional(),
    category: overtimeCategorySchema.optional(),
    reasonLo: z.string().trim().min(3).max(500).optional(),
    reasonEn: z.string().trim().min(3).max(500).optional(),
    submitNow: z.boolean().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.startTimeLocal && val.endTimeLocal && val.endTimeLocal <= val.startTimeLocal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTimeLocal'],
        message: 'Overtime end time must be strictly after start time',
      });
    }
  });

export const overtimeDecisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'RETURN']),
  comment: z.string().trim().max(500).optional().nullable(),
});

export const verifyOvertimeSchema = z.object({
  actualVerifiedMinutes: z.coerce.number().int().min(0).max(960).optional(),
  approvedPayableMinutes: z.coerce.number().int().min(0).max(960).optional(),
});

export const overtimeDashboardQuerySchema = z.object({
  from: isoDateOnlySchema.optional(),
  to: isoDateOnlySchema.optional(),
  departmentId: z.string().uuid().optional(),
  status: overtimeRequestStatusSchema.optional(),
  category: overtimeCategorySchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  search: z.string().trim().max(100).optional(),
  crossFilterKey: z.string().trim().max(48).optional(),
  crossFilterValue: z.string().trim().max(64).optional(),
  sortBy: z
    .enum(['overtimeDateLocal', 'requestCode', 'requestedMinutes', 'status', 'createdAt'])
    .default('createdAt'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const overtimeExportSchema = z.object({
  format: z.enum(['xlsx', 'pdf']),
  locale: z.enum(['lo', 'en']).default('lo'),
  from: isoDateOnlySchema.optional(),
  to: isoDateOnlySchema.optional(),
  departmentId: z.string().uuid().optional(),
  status: overtimeRequestStatusSchema.optional(),
  category: overtimeCategorySchema.optional(),
  scopeView: z.enum(['ALL', 'MY', 'DEPARTMENT']).default('ALL'),
  search: z.string().trim().max(100).optional(),
});
