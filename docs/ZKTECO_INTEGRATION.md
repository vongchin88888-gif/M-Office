# docs/ZKTECO_INTEGRATION.md — ZKTeco K50 Integration Architecture

**Reference Hardware:** ZKTeco **K50** Fingerprint Attendance Terminal (Physical reference unit observed: `LHSE-FSCAN.008`)  
**Owning Module:** `M03` Attendance Management (Device config also audited via `M14` / administered in `M15`)  
**Policy Rule:** No real LHSE device IP addresses, communication keys, or live device probes are stored or executed without explicit LHSE authorization (`OQ-ZK-01`..`OQ-ZK-04`).

---

## 1. Architectural Principles

1. **Zero Direct Hardware Coupling in Web Requests:** Next.js and synchronous user HTTP handlers NEVER open raw TCP sockets to ZKTeco terminals.
2. **Protocol Abstraction (`BiometricDeviceAdapter`):** Supports both **ADMS / iClock HTTP Push** (device pushes punches to an authenticated internal collector endpoint) and **Scheduled TCP/4370 Pull** (via isolated BullMQ worker over private VLAN/VPN), depending on confirmed K50 firmware capability (`OQ-ZK-01`).
3. **Encrypted Device Secrets:** Any device communication password (`comm_key`) or webhook HMAC token is encrypted at rest using AES-256-GCM via environment-injected master key (`DEVICE_CREDENTIAL_KEY`) and NEVER logged in plaintext.
4. **Deterministic Offline Simulator:** Non-production development and automated testing use a pluggable `ZKTecoSimulatorAdapter` generating synthetic K50 payloads matching exact K50 punch fields (`deviceCode`, `biometricPin`, `punchTime`, `verifyMode`, `inOutState`) without touching real hardware.

---

## 2. End-to-End Ingestion & Reconciliation Pipeline

```mermaid
flowchart TD
    Dev["ZKTeco K50 Fleet (e.g., LHSE-FSCAN.008)"] --> Mode{"Transport Mode (Configurable)"}
    Mode -->|Option A: Gateway Service| PushAPI["M03 Signed Ingestion Endpoint (/api/v1/integrations/attendance/events)"]
    Mode -->|Implemented Adapters| Adapters["AttendanceDeviceAdapter: ZktecoK50Adapter / UsbImportAdapter / MockDeviceAdapter"]
    Mode -->|Option B: BullMQ Pull Job| PullWorker["M03 Sync Worker (Isolated VLAN/VPN)"]

    PushAPI --> AuthCheck["Verify Device Code, IP Allowlist / Signature & Active Status"]
    PullWorker --> AuthCheck
    Sim["Dev/Test ZKTeco Simulator Adapter"] --> AuthCheck

    AuthCheck --> Dedup["Idempotent Insert into attendance_raw_logs (UNIQUE: device_id, biometric_pin, punch_time_utc)"]
    Dedup --> Map["Resolve biometric_pin -> employee_id via device_user_mappings"]
    Map --> Reconcile["BullMQ Reconciliation Job (Timezone: Asia/Vientiane)"]
    Reconcile --> Rules["Apply shift_policies + holiday_calendars + M04 approved leaves"]
    Rules --> Daily["Upsert attendance_daily_records (ON_TIME, LATE, EARLY_LEAVE, ABSENT, ON_LEAVE)"]
    Daily --> Notify["Invalidate Redis Cache + Broadcast SSE (attendance.daily.reconciled)"]
```

---

## 3. Data Normalization, Timezone & Idempotency Rules

1. **Clock Normalization (`Asia/Vientiane` -> UTC):**
   - K50 hardware stores local device wall-clock timestamps without timezone offsets.
   - The adapter interprets raw terminal timestamps using the device's configured IANA timezone (`timezone = 'Asia/Vientiane'`), converts them to UTC `TIMESTAMPTZ`, and retains `raw_device_timestamp` for forensic auditability.
   - Clock-drift alerts (`security_events` / `device_sync_jobs`) trigger if device clock deviates beyond configurable threshold (`clock_drift_threshold_sec`).
2. **Deduplication & Replay Safety:**
   - Unique database constraint on `(device_id, biometric_pin, punch_time_utc)` guarantees repeated polls or ADMS retries never create duplicate punches.
   - Configurable punch debounce window (`debounce_seconds`, e.g., ignoring accidental double-finger taps within `N` seconds while preserving raw forensic logs).
3. **Unmapped Biometric PIN Handling:**
   - Unknown or unmapped `device_user_id` punches are quarantined in `attendance_quarantine_events` (status `PENDING`) instead of dropping or fabricating employee records, while mapped punches are idempotently written to immutable `attendance_raw_logs` via the `@moffice/attendance-gateway` offline persistent queue and `/api/v1/integrations/attendance/events`.
- Reference device `LHSE-FSCAN.008` is seeded as `PENDING_PHYSICAL_TEST` (`connection_mode = MOCK`, `is_real_hardware_authorized = false`); live TCP/IP hardware access requires explicit firmware/SDK precheck and authorization via `POST /api/v1/attendance/devices/:id/authorize`.

---

## 4. Failure Modes & Recovery

| Failure Scenario | Behavior & Recovery Mechanism |
| --- | --- |
| **Device Offline / LAN Outage** | ZKTeco K50 buffers punches internally in flash memory; BullMQ sync worker marks device `OFFLINE` after `N` consecutive failures, triggers admin alert, and backfills missing window automatically upon reconnect using `last_successful_cursor`. |
| **Duplicate Sync / Retry Storm** | Distributed Redis lock (`lock:zkteco:sync:<deviceId>`) prevents concurrent polls to the same K50 terminal; unique index enforces idempotent raw log storage. |
| **Unmapped Employee PIN** | Raw punch retained safely; once HR maps `biometric_pin` -> `employee_id`, clicking "Reconcile Pending" replays affected dates transactionally. |
| **Power / Clock Drift on Terminal** | Sync pre-check inspects terminal time vs NTP (`Asia/Vientiane`); drift beyond threshold logs an alert and flags records for review; time sync command requires explicit admin authorization. |
| **Unauthorized Network Access Attempt** | ADMS collector enforces IP allowlist + device secret/token check; rejections logged to `security_events` and rate-limited. |

---

## 5. Configurable Device Registry Contract

All device metadata lives in `biometric_devices` (no hardcoded hostnames/IPs in code):
- `device_code` (e.g., `LHSE-FSCAN.008` — physical asset label)
- `serial_number` (configurable)
- `model` (`ZKTECO_K50`)
- `transport_mode` (`ADMS_PUSH` | `TCP_PULL` | `SIMULATOR`)
- `endpoint_host` (`<DEVICE_IP_PLACEHOLDER>` — encrypted or restricted admin field)
- `endpoint_port` (configurable, e.g., standard ZKTeco TCP port when `TCP_PULL` authorized)
- `encrypted_comm_key` (AES-256-GCM encrypted)
- `timezone` (`Asia/Vientiane`)
- `location_label`, `department_id` (optional scope link), `is_active`, `last_heartbeat_at`, `last_sync_status`
