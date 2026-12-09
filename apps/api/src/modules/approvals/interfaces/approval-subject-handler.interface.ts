import type { ApprovalRequestType, Prisma } from '@moffice/database';
import type { WorkflowInstanceStatusDto } from '@moffice/types';

export interface ApprovalWorkflowOutcomeContext {
  instanceId: string;
  instanceCode: string;
  requestType: ApprovalRequestType;
  subjectType: string;
  subjectId: string;
  subjectCode: string;
  actorUserId: string;
  comment: string | null;
  status: WorkflowInstanceStatusDto;
  tx: Prisma.TransactionClient;
  correlationId: string;
}

export interface ApprovalWorkflowPostCommitContext {
  instanceId: string;
  instanceCode: string;
  requestType: ApprovalRequestType;
  subjectType: string;
  subjectId: string;
  actorUserId: string;
  status: WorkflowInstanceStatusDto;
}

export interface ApprovalSubjectHandler {
  onOutcomeInTx(ctx: ApprovalWorkflowOutcomeContext): Promise<void>;
  onAfterCommit?(ctx: ApprovalWorkflowPostCommitContext): Promise<void>;
}

/**
 * M04 Leave Management workflow hook interface.
 * Phase 08 (Leave Management M04 balances/requests) is not yet implemented;
 * once implemented, M04 binds this port into ApprovalEngineService under 'LeaveRequest'.
 */
export interface LeaveWorkflowIntegrationPort {
  isLeaveModuleReady(): boolean;
  startLeaveApprovalWorkflow(params: {
    leaveRequestId: string;
    requestCode: string;
    employeeId: string;
    requesterUserId: string;
    departmentId: string | null;
    totalDays: number;
    leaveTypeCode: string;
    summaryLo?: string | null;
    summaryEn?: string | null;
    attachmentFileIds?: string[];
  }): Promise<{ workflowInstanceId: string; instanceCode: string }>;
}
