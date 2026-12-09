# ຄູ່ມືຜູ້ດູແລລະບົບ M-Office (LHSE) — Administration Manual (Lao)

> [!IMPORTANT]
> ເອກະສານນີ້ໃຊ້ສຳລັບຜູ້ດູແລລະບົບໄອທີ (`IT_ADMIN` / `SUPER_ADMIN`) ແລະ ຜູ້ປະຕິບັດງານ Production ຂອງ **ລັດວິສາຫະກິດຖືຮຸ້ນລາວ (LHSE)**. ຫ້າມນຳເອົາຂໍ້ມູນທົດລອງ (`DEMO-EMP-*`, `DEV-EMP-*`, `dev.*`) ຂຶ້ນລະບົບຈິງໂດຍເດັດຂາດ.

---

## 1. ພາບລວມສະຖາປັດຕະຍະກຳການດຳເນີນງານ (Production Runtime)

ລະບົບ M-Office ແຍກສະພາບແວດລ້ອມເປັນ 3 ຊັ້ນ:
- `development`: ສຳລັບພັດທະນາໃນເຄື່ອງນັກພັດທະນາເທົ່ານັ້ນ (ອະນຸຍາດ `DEMO_MODE=true`).
- `staging`: ສຳລັບ UAT ແລະ ທົດສອບກ່ອນຂຶ້ນຈິງ (ຕ້ອງຕັ້ງ `DEMO_MODE=false`, `SEED_DEMO_DATA=false`, `SWAGGER_ENABLED=false`).
- `production`: ສຳລັບການນຳໃຊ້ຈິງຂອງພະນັກງານ LHSE ທັງໝົດ 103 ຄົນ (ບັງຄັບ TLS 1.2/1.3, ບໍ່ມີບັນຊີ `dev.*`, ບໍ່ມີຂໍ້ມູນ Demo).

ຊຸດ Container Production (`infrastructure/compose/docker-compose.production.yml`) ປະກອບດ້ວຍ:
1. `nginx`: Reverse proxy HTTPS + rate limit ຊັ້ນນອກ (`edge_net`).
2. `web`: Next.js frontend server (`@moffice/web`).
3. `api`: NestJS API ຫຼັກ (`API_RUNTIME_ROLE=api` — ປິດ scheduler/worker ຊ້ຳຊ້ອນ).
4. `worker`: NestJS Background Worker ສະເພາະ (`node dist/worker.js`, `API_RUNTIME_ROLE=worker`, `BACKUP_SCHEDULER_ENABLED=true`) ສຳລັບ BullMQ (`notifications`, `approvals`, `tasks`, `reports`) ແລະ ການສຳຮອງຂໍ້ມູນອັດຕະໂນມັດ.
5. `attendance-gateway`: ເຊື່ອມຕໍ່ເຄື່ອງສະແກນນີ້ວມື ZKTeco K50 (`LHSE-FSCAN.008`) ໃນ LAN ພາຍໃນ (`lan_biometric_net`).
6. `postgres`, `redis`, `minio`, `prometheus`: ຢູ່ໃນເຄືອຂ່າຍສ່ວນຕົວ `internal_net` ທີ່ປິດການເຂົ້າເຖິງຈາກອິນເຕີເນັດ.

---

## 2. ການເລີ່ມຕົ້ນລະບົບ Production ຄັ້ງທຳອິດ (Admin Bootstrap)

1. ກວດສອບຕົວແປສະພາບແວດລ້ອມໃນ `.env` ໂດຍອີງຕາມ [`.env.production.example`](../../.env.production.example) (ສ້າງ key ໃໝ່ດ້ວຍ CSPRNG ທຸກຄ່າ).
2. ແລ່ນ Database Migration:
   ```bash
   pnpm ops:migrate -- --confirm
   ```
3. ສ້າງໂຄງສ້າງພື້ນຖານ (Permissions 82 ລາຍການ, Roles 10 ບົດບາດ) ແລະ ບັນຊີ `SUPER_ADMIN` ທຳອິດ **ໂດຍບໍ່ສ້າງບັນຊີ `dev.*`**:
   ```bash
   PROD_BOOTSTRAP_ADMIN_USERNAME=lhse.admin \
   PROD_BOOTSTRAP_ADMIN_EMAIL=it-admin@lhse.la \
   PROD_BOOTSTRAP_ADMIN_PASSWORD='<StrongPassword>' \
   pnpm ops:bootstrap -- --confirm-bootstrap
   ```
   - ຖ້າລະບົບພົບຂໍ້ມູນ `isDemoRecord=true` ຫຼື `isDevOnly=true` ຢູ່ໃນຖານຂໍ້ມູນ, ຄຳສັ່ງຈະປະຕິເສດທັນທີ.

---

## 3. ການນຳເຂົ້າຂໍ້ມູນຈິງ LHSE (5 ພະແນກ / 103 ພະນັກງານ)

ໃຊ້ເຄື່ອງມື `pnpm ops:import` ເພື່ອນຳເຂົ້າໄຟລ໌ທີ່ໄດ້ຮັບອະນຸຍາດຈາກ HR ແລະ IT ຕາມຂໍ້ກຳນົດໃນ [prod-import/README.md](../../infrastructure/templates/prod-import/README.md):

1. **ກວດສອບກ່ອນຂຽນລົງຖານຂໍ້ມູນ (Dry-Run ເປັນຄ່າເລີ່ມຕົ້ນ):**
   ```bash
   pnpm ops:import -- --source-dir /opt/moffice/prod-data
   ```
   - ລະບົບຈະກວດຈັບ ແລະ **ປະຕິເສດທັນທີ (`PROD_IMPORT_REJECT_DEMO`)** ຫາກພົບລະຫັດ `DEMO-EMP-*`, `DEV-EMP-*`, `.demo.invalid`, `.local.invalid`, `dev.*`, ຫຼື ໂຄງສ້າງສາຍບັງຄັບບັນຊາທີ່ວົນຮອບ (`PROD_IMPORT_MANAGER_CYCLE`).
2. **ບັນທຶກລົງຖານຂໍ້ມູນຈິງ (`--apply`):**
   ```bash
   pnpm ops:import -- --source-dir /opt/moffice/prod-data --apply --approval-ref LHSE-HR-2026-001
   ```
   - ຂຽນຂໍ້ມູນທັງໝົດແບບ Atomic Transaction: 5 ພະແນກ, ຕຳແໜ່ງງານ, 103 ພະນັກງານ (2 ຮອບເພື່ອຜູກ `managerId`), ເລກ PIN ເຄື່ອງສະແກນ, ຕາຕະລາງເຮັດວຽກ, ນະໂຍບາຍລາພັກທີ່ອະນຸມັດ, ແລະ ຕາຕະລາງສິດການອະນຸມັດ (`M07`).

---

## 4. ການຄຸ້ມຄອງຜູ້ໃຊ້, ບົດບາດ ແລະ ໂໝດບຳລຸງຮັກສາ (`/admin/*`)

- **ຄຸ້ມຄອງຜູ້ໃຊ້ (`/admin/users`):** ສ້າງບັນຊີໃຫ້ພະນັກງານທີ່ນຳເຂົ້າແລ້ວ, ອອກ Activation/Reset Token, ລັອກ ຫຼື ປົດລັອກບັນຊີທີ່ຖືກລັອກຊົ່ວຄາວ.
- **ບົດບາດ ແລະ ສິດ (`/admin/roles`, `/admin/permissions`):** ກຳນົດສິດ 4 ລະດັບ (`GLOBAL`, `DEPARTMENT`, `ASSIGNED`, `OWN`) ແລະ ແຍກສິດລະຫວ່າງ `SUPER_ADMIN`/`IT_ADMIN` ກັບ `AUDITOR` (ຜູ້ກວດສອບອ່ານລາຍງານໄດ້ຢ່າງດຽວ ແຕ່ບໍ່ສາມາດປ່ຽນສິດ ຫຼື ສຳຮອງຂໍ້ມູນ).
- **ປະຕິບັດການລະບົບ ແລະ ໂໝດບຳລຸງຮັກສາ (`/admin/operations`):**
  - ເບິ່ງສະຖານະ Dependency (PostgreSQL, Redis, Private Storage, ZKTeco Gateway), BullMQ Queue, Migration ຫຼ້າສຸດ, ຄວາມສະອາດຂໍ້ມູນ (`Demo/Dev = 0`), ແລະ ເງື່ອນໄຂ 7 ຂໍ້ກ່ອນຂຶ້ນ Go-Live.
  - **ເປີດ/ປິດ ໂໝດບຳລຸງຮັກສາ (`Maintenance Mode`):** ເມື່ອເປີດ, ລະບົບຈະສະແດງແຖບແຈ້ງເຕືອນສອງພາສາຢູ່ທຸກໜ້າ ແລະ ສະກັດຄຳຮ້ອງຂໍຂອງຜູ້ໃຊ້ທົ່ວໄປດ້ວຍລະຫັດ HTTP `503 SYSTEM_MAINTENANCE_ACTIVE` ໃນຂະນະທີ່ `SUPER_ADMIN` ແລະ `IT_ADMIN` ຍັງສາມາດເຂົ້າກວດສອບ ແລະ ປິດໂໝດໄດ້ປົກກະຕິ.

---

## 5. ການຄຸ້ມຄອງເຄື່ອງສະແກນນີ້ວມື ZKTeco K50 (`LHSE-FSCAN.008`)

1. ເຂົ້າເມນູ **ການຕັ້ງຄ່າ -> ອຸປະກອນລົງເວລາ (`/attendance/devices`)**.
2. ຕັ້ງຄ່າ IP ພາຍໃນ LAN (`10.x.x.x` / `192.168.x.x`), Port ແລະ CommKey ຈິງ (ຫ້າມເກັບເປັນ plaintext — ລະບົບເຂົ້າລະຫັດ `AES-256-GCM`).
3. ແລ່ນ **Pre-check** ແລະ ຂໍອະນຸມັດ **Physical Hardware Validation Gate** ກ່ອນປ່ຽນຈາກ `MOCK` ເປັນການດຶງຂໍ້ມູນຈິງ.
4. ຜູກ PIN ຈາກເຄື່ອງສະແກນເຂົ້າກັບລະຫັດພະນັກງານ ແລະ ກວດລາຍການ **Quarantine** ສຳລັບ PIN ທີ່ຍັງບໍ່ທັນໄດ້ຜູກ.

---

## 6. ການຕິດຕາມລະບົບ, ການສຳຮອງຂໍ້ມູນ ແລະ ການກວດສອບຄວາມປອດໄພ

- **ແຜງຄວາມປອດໄພ (`/security`, `/security/sessions`):** ຕິດຕາມການເຂົ້າສູ່ລະບົບລົ້ມເຫຼວ, Session ທີ່ເປີດໃຊ້ຢູ່, ການລັອກບັນຊີ, Event ຄວາມປອດໄພ, ແລະ ສັ່ງ Run Backup / Restore Drill ດ້ວຍມື.
- **ຄຳສັ່ງ CLI ສຳຄັນ:**
  - ກວດສອບສຸຂະພາບລະບົບທັງໝົດ: `pnpm ops:monitor`
  - ສຳຮອງຂໍ້ມູນທັນທີ: `pnpm backup:run`
  - ທົດສອບກູ້ຄືນໃນຖານຂໍ້ມູນຊົ່ວຄາວ: `pnpm backup:drill`
  - ກວດລາຍການສຳຮອງທີ່ພ້ອມ Rollback: `pnpm ops:rollback -- --list`

ເບິ່ງລາຍລະອຽດເພີ່ມເຕີມໃນ [ຄູ່ມືກູ້ຄືນລະບົບ (DR)](../BACKUP_DISASTER_RECOVERY.md) ແລະ [ຄູ່ມືແກ້ໄຂບັນຫາ](../TROUBLESHOOTING.md).
