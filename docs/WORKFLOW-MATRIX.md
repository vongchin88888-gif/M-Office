# SmartOffice-LHSE Approval Workflow Matrix (`WORKFLOW-MATRIX.md`)

**Engine:** Centralized `M07` (`ApprovalEngineService`, versioned `workflow_definitions` -> `workflow_versions` -> `workflow_steps`)  
**Immutability:** Trigger-protected `approval_actions` (`trg_approval_actions_immutable`), non-legally-binding e-signature disclosure banner (`is_legally_binding_e_signature = false`)  
**Concurrency & Safety:** `ALLOW_SELF_APPROVAL = false` on all workflows (unless overridden by strict policy config); department boundaries enforced via `ScopeAuthorizationService`.

---

## Seeded Workflow Definitions (`database/seeds/seed.ts`)

| Workflow Code | Module | Subject Type | Request Type Enum | Stage 1 | Stage 2 / Condition | Stage 3 |
| --- | --- | --- | --- | --- | --- | --- |
| `WF_ATTENDANCE_CORRECTION_DEFAULT` | `M03` | `AttendanceCorrection` | `ATTENDANCE_CORRECTION` | `DEPARTMENT_HEAD` (`SEQUENTIAL`, 24h SLA, esc -> `HR_MANAGER`) | — | — |
| `WF_OVERTIME_REQUEST_DEFAULT` | `M03` | `OvertimeRequest` | `ATTENDANCE_CORRECTION` | `DEPT_HEAD_OT_REVIEW`: `DEPARTMENT_HEAD` (`SEQUENTIAL`, 24h SLA, esc -> `HR_MANAGER`) | `HR_OT_VERIFICATION`: `HR_MANAGER` (`SEQUENTIAL`, 48h SLA, esc -> `EXECUTIVE`) | — |
| `WF_LEAVE_REQUEST_DEFAULT` | `M04` | `LeaveRequest` | `LEAVE_REQUEST` | `DEPT_HEAD_REVIEW`: `DEPARTMENT_HEAD` (`SEQUENTIAL`, 24h SLA, esc -> `HR_MANAGER`) | `HR_POLICY_CHECK`: `HR_MANAGER` (`SEQUENTIAL`, conditional `totalDays >= 3`, 24h SLA, esc -> `EXECUTIVE`) | — |
| `WF_LEAVE_CANCELLATION_DEFAULT` | `M04` | `LeaveCancellationRequest` | `LEAVE_REQUEST` | `DEPT_HEAD_CANCEL_REVIEW`: `DEPARTMENT_HEAD` (`SEQUENTIAL`, 24h SLA, esc -> `HR_MANAGER`) | `HR_CANCEL_REFUND_CHECK`: `HR_MANAGER` (`SEQUENTIAL`, 24h SLA, esc -> `EXECUTIVE`) | — |
| `WF_KPI_EVALUATION_DEFAULT` | `M02` | `KpiEvaluation` | `INTERNAL_REQUEST` | `DEPT_HEAD_KPI_REVIEW`: `DEPARTMENT_HEAD` (`SEQUENTIAL`, 48h SLA, esc -> `HR_MANAGER`) | `HR_KPI_CALIBRATION`: `HR_MANAGER` (`SEQUENTIAL`, 48h SLA, esc -> `EXECUTIVE`) | — |
| `WF_DOCUMENT_APPROVAL_DEFAULT` | `M05` | `Document` | `DOCUMENT_APPROVAL` | `DEPARTMENT_HEAD` (24h SLA) | `DOCUMENT_OFFICER` (24h SLA) | `EXECUTIVE` |
| `WF_ASSET_TRANSFER_DEFAULT` | `M08` | `AssetTransferRequest` | `ASSET_TRANSFER` | `DEPARTMENT_HEAD` | `ASSET_OFFICER` | — |
| `WF_VEHICLE_BOOKING_DEFAULT` | `M09` | `VehicleBookingRequest` | `VEHICLE_BOOKING` | `DEPARTMENT_HEAD` | `VEHICLE_OFFICER` | — |
| `WF_INTERNAL_REQUEST_DEFAULT` | `M07` | Generic | `INTERNAL_REQUEST` | `DEPARTMENT_HEAD` | `EXECUTIVE` | — |
| `WF_ESS_PROFILE_CHANGE_DEFAULT` | `M12` | `EssProfileChangeRequest` | `INTERNAL_REQUEST` | `HR_MANAGER` (esc -> `SUPER_ADMIN`) | — | — |

---

## Execution Modes & Callback Semantics

1. **`SEQUENTIAL`:** Stage tasks unlock strictly in ascending `(stage_order, step_order)`. Remaining stages wait in `PENDING` until prior stage completes.
2. **`PARALLEL_ALL`:** All tasks sharing a `stage_order` unlock together; workflow transitions to `IN_REVIEW` until every branch task records `APPROVE` (verified automatically by integration test `TEST-WF-PB-PAR-*`).
3. **Conditional Routing (`conditionJson`):** Evaluated deterministically by `condition-evaluator.ts` (e.g., `WF_LEAVE_REQUEST_DEFAULT` Stage 2 triggers only when `{ field: 'totalDays', op: 'GTE', value: 3 }`).
4. **Acting Delegation:** Authorized via `M07` `Delegation` rows (`delegate_user_id`, active time window, matching request type/department), audited in `approval_actions.delegated_from_user_id`.
5. **Domain State Sync (`ApprovalSubjectHandler`):**
   - `'LeaveRequest'` -> `LeaveService.onOutcomeInTx` (`DEDUCT` vs `RELEASE_RESERVE`)
   - `'LeaveCancellationRequest'` -> `LeaveService.onOutcomeInTx` (`REFUND` vs restore `APPROVED`)
   - `'OvertimeRequest'` -> `OvertimeService.onOutcomeInTx` (`APPROVED`/`REJECTED`/`RETURNED`)
   - `'KpiEvaluation'` -> `HrKpiService.onOutcomeInTx` (`COMPLETED`/`CANCELLED`/`MANAGER_REVIEWED`)
