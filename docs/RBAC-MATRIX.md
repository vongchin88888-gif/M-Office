# SmartOffice-LHSE RBAC Permission & Scope Matrix (`RBAC-MATRIX.md`)

**Registry Totals:** `100` permissions across `12` system roles (`database/seeds/seed.ts`)  
**Enforcement Layer:** `JwtAuthGuard` -> `RbacGuard` (`@RequirePermissions`, `@RequireAnyPermissions`) -> `ScopeAuthorizationService` (`GLOBAL`, `DEPARTMENT`, `OWN`) -> `ScopeAuthorization` Postgres queries.

---

## 1. System Roles Overview (`12` Canonical Roles)

| Role Code | Lao Name | English Name | Default Data Scope | Confidential HR / Audit Notes |
| --- | --- | --- | --- | --- |
| `SUPER_ADMIN` | ຜູ້ບໍລິຫານລະບົບສູງສຸດ | Super Admin | `GLOBAL` | Full break-glass administration across all `100` permissions |
| `IT_ADMIN` | ຜູ້ບໍລິຫານລະບົບ IT | IT Administrator | `GLOBAL` | **Does NOT receive confidential HR (`leave:policy:manage`, `hr:kpi:*`, `hr:pii:read`)**; only `OWN` self-service leave |
| `EXECUTIVE` | ຄະນະຜູ້ບໍລິຫານ | Executive | `GLOBAL` | Organization-wide oversight, M01/M04/M03-OT/M02 KPI approval & export; blocked from self-approval |
| `DIRECTOR` | ຜູ້ອຳນວຍການ | Director | `GLOBAL` | Director-tier final approval & org oversight across HR/Leave/OT/KPI/Reports |
| `DEPUTY_DIRECTOR` | ຮອງຜູ້ອຳນວຍການ (ຊີ້ນຳພະແນກ) | Deputy Director (Supervisory) | `DEPARTMENT` | Supervisory department-scoped approvals & exports across HR/Leave/OT/KPI |
| `HR_MANAGER` | ຜູ້ຈັດການຝ່າຍບຸກຄະລາກອນ | HR Manager | `GLOBAL` | Full HR/Leave/OT/KPI administration, policy approval (`leave:policy:manage`), entitlements & calibration |
| `DEPT_HEAD` | ຫົວໜ້າພະແນກ | Department Head | `DEPARTMENT` | Scoped strictly to own/supervisory department (`departmentId`); cross-dept access yields `403` |
| `DOCUMENT_OFFICER` | ພະນັກງານຄຸ້ມຄອງເອກະສານ | Document Officer | `GLOBAL` | M05 registry/dispatch governance + `OWN` leave/OT/KPI |
| `ASSET_OFFICER` | ພະນັກງານຄຸ້ມຄອງຊັບສິນ | Asset Officer | `GLOBAL` | M08 custody governance + `OWN` leave/OT/KPI |
| `VEHICLE_OFFICER` | ພະນັກງານຄຸ້ມຄອງພາຫະນະ | Vehicle Officer | `GLOBAL` | M09 fleet/dispatch governance + `OWN` leave/OT/KPI |
| `EMPLOYEE` | ພະນັກງານ | Employee | `OWN` | Own-record scope (`employeeId = caller.employeeId`); cross-employee IDOR blocked `403` |
| `AUDITOR` | ຜູ້ກວດສອບ | Auditor | `GLOBAL` | **Read-only (`VIEW`/`EXPORT`/`AUDIT`) across all modules**; zero create/approve/manage/mutation grants |

---

## 2. Phase B Permission Matrix (`leave:*`, `overtime:*`, `hr:kpi:*`)

| Permission Code | `SUPER_ADMIN` | `IT_ADMIN` | `HR_MANAGER` | `EXECUTIVE` / `DIRECTOR` | `DEPUTY_DIRECTOR` | `DEPT_HEAD` | `AUDITOR` | `EMPLOYEE` / Officers |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `leave:request:view` | `GLOBAL` | `OWN` | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | `GLOBAL` | `OWN` |
| `leave:request:create` | `GLOBAL` | `OWN` | `OWN` | `OWN` | `OWN` | `OWN` | — | `OWN` |
| `leave:request:approve` | `GLOBAL` | — | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | — | — |
| `leave:request:reject` | `GLOBAL` | — | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | — | — |
| `leave:request:cancel` | `GLOBAL` | `OWN` | `GLOBAL` | `OWN` | `OWN` | `OWN` | — | `OWN` |
| `leave:policy:manage` | `GLOBAL` | — | `GLOBAL` | — | — | — | — | — |
| `leave:report:export` | `GLOBAL` | — | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | `GLOBAL` | — |
| `overtime:request:view` | `GLOBAL` | `OWN` | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | `GLOBAL` | `OWN` |
| `overtime:request:create` | `GLOBAL` | `OWN` | `OWN` | `OWN` | `OWN` | `OWN` | — | `OWN` |
| `overtime:request:approve` | `GLOBAL` | — | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | — | — |
| `overtime:request:reject` | `GLOBAL` | — | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | — | — |
| `overtime:report:export` | `GLOBAL` | — | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | `GLOBAL` | — |
| `hr:kpi:view` | `GLOBAL` | `OWN` | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | `GLOBAL` | `OWN` |
| `hr:kpi:create` | `GLOBAL` | `OWN` | `GLOBAL` | — | — | `DEPARTMENT` | — | `OWN` |
| `hr:kpi:manage` | `GLOBAL` | — | `GLOBAL` | — | — | `DEPARTMENT` | — | — |
| `hr:kpi:approve` | `GLOBAL` | — | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | — | — |
| `hr:kpi:export` | `GLOBAL` | — | `GLOBAL` | `GLOBAL` | `DEPARTMENT` | `DEPARTMENT` | `GLOBAL` | — |

---

## 3. Hard Isolation Guardrails Verified by Automated Tests

1. **System Admin vs Confidential HR:** `IT_ADMIN` does NOT hold `hr:pii:read`, `leave:policy:manage`, `hr:kpi:manage`, `leave:request:approve`, or `overtime:request:approve`.
2. **Self-Approval Prohibition:** Regardless of role (`DEPT_HEAD`, `HR_MANAGER`, `EXECUTIVE`, etc.), attempting to approve/reject/return one's own Leave, Overtime, or KPI workflow is blocked (`403 SELF_APPROVAL_FORBIDDEN`). Only `SUPER_ADMIN` retains documented emergency admin override fallback in M07 where configured.
3. **Cross-Department Isolation:** `DEPT_HEAD` / `DEPUTY_DIRECTOR` targeting employees outside `departmentScopeIds` receive `403 RBAC_DEPARTMENT_DENIED`.
4. **Private Storage Attachments:** `/leave/requests/:id/attachments/:fileId` validates both permission and record scope before streaming `FileObject` bytes with `Content-Security-Policy: sandbox`.
