-- Phase 13: Vehicle Management (M09)

-- 1. Create Enums
CREATE TYPE "VehicleType" AS ENUM ('SEDAN', 'SUV', 'PICKUP', 'VAN', 'MINIBUS', 'TRUCK');
CREATE TYPE "VehicleFuelType" AS ENUM ('GASOLINE', 'DIESEL', 'HYBRID', 'ELECTRIC');
CREATE TYPE "VehicleStatus" AS ENUM ('AVAILABLE', 'IN_USE', 'MAINTENANCE', 'INACTIVE');
CREATE TYPE "VehicleBookingStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'RETURNED', 'APPROVED', 'DISPATCHED', 'COMPLETED', 'REJECTED', 'CANCELLED');
CREATE TYPE "VehicleMaintenanceType" AS ENUM ('ROUTINE_SERVICE', 'REPAIR', 'TIRE_BATTERY', 'INSPECTION', 'INSURANCE_RENEWAL', 'OTHER');
CREATE TYPE "VehicleMaintenanceStatus" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- 2. Create Table: vehicles
CREATE TABLE "vehicles" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "vehicle_code" VARCHAR(32) NOT NULL,
  "plate_number" VARCHAR(32) NOT NULL,
  "make" VARCHAR(80) NOT NULL,
  "model" VARCHAR(120) NOT NULL,
  "year" INTEGER,
  "color_lo" VARCHAR(64),
  "color_en" VARCHAR(64),
  "vehicle_type" "VehicleType" NOT NULL DEFAULT 'SUV',
  "fuel_type" "VehicleFuelType" NOT NULL DEFAULT 'DIESEL',
  "capacity_seats" INTEGER NOT NULL DEFAULT 5,
  "department_id" UUID,
  "odometer_km" INTEGER NOT NULL DEFAULT 0,
  "registration_expiry_date" DATE,
  "insurance_expiry_date" DATE,
  "inspection_expiry_date" DATE,
  "next_maintenance_date" DATE,
  "next_maintenance_km" INTEGER,
  "status" "VehicleStatus" NOT NULL DEFAULT 'AVAILABLE',
  "gps_tracking_enabled" BOOLEAN NOT NULL DEFAULT false,
  "notes" VARCHAR(500),
  "created_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),

  CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vehicles_odometer_nonneg_chk" CHECK ("odometer_km" >= 0),
  CONSTRAINT "vehicles_capacity_chk" CHECK ("capacity_seats" >= 1),
  CONSTRAINT "vehicles_next_maint_km_chk" CHECK ("next_maintenance_km" IS NULL OR "next_maintenance_km" >= 0)
);

CREATE UNIQUE INDEX "vehicles_vehicle_code_key" ON "vehicles"("vehicle_code");
CREATE UNIQUE INDEX "vehicles_plate_number_key" ON "vehicles"("plate_number");
CREATE INDEX "vehicles_status_deleted_at_idx" ON "vehicles"("status", "deleted_at");
CREATE INDEX "vehicles_department_id_status_idx" ON "vehicles"("department_id", "status");
CREATE INDEX "vehicles_registration_expiry_date_idx" ON "vehicles"("registration_expiry_date");
CREATE INDEX "vehicles_insurance_expiry_date_idx" ON "vehicles"("insurance_expiry_date");

ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Create Table: drivers
CREATE TABLE "drivers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "driver_code" VARCHAR(32) NOT NULL,
  "employee_id" UUID NOT NULL,
  "license_number" VARCHAR(64) NOT NULL,
  "license_category" VARCHAR(24) NOT NULL DEFAULT 'B',
  "license_expiry_date" DATE NOT NULL,
  "is_available" BOOLEAN NOT NULL DEFAULT true,
  "notes" VARCHAR(500),
  "created_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),

  CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "drivers_driver_code_key" ON "drivers"("driver_code");
CREATE UNIQUE INDEX "drivers_employee_id_key" ON "drivers"("employee_id");
CREATE UNIQUE INDEX "drivers_license_number_key" ON "drivers"("license_number");
CREATE INDEX "drivers_is_available_deleted_at_idx" ON "drivers"("is_available", "deleted_at");
CREATE INDEX "drivers_license_expiry_date_idx" ON "drivers"("license_expiry_date");

ALTER TABLE "drivers" ADD CONSTRAINT "drivers_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 4. Create Table: vehicle_requests
CREATE TABLE "vehicle_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_code" VARCHAR(48) NOT NULL,
  "requester_user_id" UUID NOT NULL,
  "requester_employee_id" UUID,
  "department_id" UUID NOT NULL,
  "vehicle_id" UUID,
  "driver_id" UUID,
  "purpose_lo" VARCHAR(300) NOT NULL,
  "purpose_en" VARCHAR(300) NOT NULL,
  "destination_lo" VARCHAR(300) NOT NULL,
  "destination_en" VARCHAR(300) NOT NULL,
  "passenger_count" INTEGER NOT NULL DEFAULT 1,
  "requires_driver" BOOLEAN NOT NULL DEFAULT true,
  "departure_at_utc" TIMESTAMPTZ(6) NOT NULL,
  "return_at_utc" TIMESTAMPTZ(6) NOT NULL,
  "departure_date_local" VARCHAR(10) NOT NULL,
  "return_date_local" VARCHAR(10) NOT NULL,
  "status" "VehicleBookingStatus" NOT NULL DEFAULT 'DRAFT',
  "workflow_instance_id" UUID,
  "cancellation_reason" VARCHAR(500),
  "cancelled_at_utc" TIMESTAMPTZ(6),
  "cancelled_by_user_id" UUID,
  "dispatched_at_utc" TIMESTAMPTZ(6),
  "dispatched_by_user_id" UUID,
  "returned_at_utc" TIMESTAMPTZ(6),
  "returned_by_user_id" UUID,
  "notes" VARCHAR(500),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  "deleted_at" TIMESTAMPTZ(6),

  CONSTRAINT "vehicle_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vehicle_requests_passenger_count_chk" CHECK ("passenger_count" >= 1),
  CONSTRAINT "vehicle_requests_window_chk" CHECK ("return_at_utc" > "departure_at_utc")
);

CREATE UNIQUE INDEX "vehicle_requests_request_code_key" ON "vehicle_requests"("request_code");
CREATE INDEX "vehicle_requests_vehicle_window_idx" ON "vehicle_requests"("vehicle_id", "departure_at_utc", "return_at_utc", "status");
CREATE INDEX "vehicle_requests_driver_window_idx" ON "vehicle_requests"("driver_id", "departure_at_utc", "return_at_utc", "status");
CREATE INDEX "vehicle_requests_department_window_idx" ON "vehicle_requests"("department_id", "departure_at_utc", "status");
CREATE INDEX "vehicle_requests_requester_idx" ON "vehicle_requests"("requester_user_id", "departure_at_utc");
CREATE INDEX "vehicle_requests_status_date_idx" ON "vehicle_requests"("status", "departure_date_local");

ALTER TABLE "vehicle_requests" ADD CONSTRAINT "vehicle_requests_requester_user_id_fkey" FOREIGN KEY ("requester_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_requests" ADD CONSTRAINT "vehicle_requests_requester_employee_id_fkey" FOREIGN KEY ("requester_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_requests" ADD CONSTRAINT "vehicle_requests_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_requests" ADD CONSTRAINT "vehicle_requests_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_requests" ADD CONSTRAINT "vehicle_requests_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_requests" ADD CONSTRAINT "vehicle_requests_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_requests" ADD CONSTRAINT "vehicle_requests_dispatched_by_user_id_fkey" FOREIGN KEY ("dispatched_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_requests" ADD CONSTRAINT "vehicle_requests_returned_by_user_id_fkey" FOREIGN KEY ("returned_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 5. Create Table: vehicle_trip_logs
CREATE TABLE "vehicle_trip_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "trip_code" VARCHAR(48) NOT NULL,
  "vehicle_request_id" UUID NOT NULL,
  "vehicle_id" UUID NOT NULL,
  "driver_id" UUID,
  "start_odometer_km" INTEGER NOT NULL,
  "end_odometer_km" INTEGER,
  "distance_km" INTEGER NOT NULL DEFAULT 0,
  "actual_departure_at_utc" TIMESTAMPTZ(6) NOT NULL,
  "actual_return_at_utc" TIMESTAMPTZ(6),
  "condition_notes" VARCHAR(500),
  "logged_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "vehicle_trip_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vehicle_trip_logs_odometer_chk" CHECK (
    "start_odometer_km" >= 0
    AND "distance_km" >= 0
    AND ("end_odometer_km" IS NULL OR "end_odometer_km" >= "start_odometer_km")
  )
);

CREATE UNIQUE INDEX "vehicle_trip_logs_trip_code_key" ON "vehicle_trip_logs"("trip_code");
CREATE UNIQUE INDEX "vehicle_trip_logs_vehicle_request_id_key" ON "vehicle_trip_logs"("vehicle_request_id");
CREATE INDEX "vehicle_trip_logs_vehicle_departure_idx" ON "vehicle_trip_logs"("vehicle_id", "actual_departure_at_utc");
CREATE INDEX "vehicle_trip_logs_driver_departure_idx" ON "vehicle_trip_logs"("driver_id", "actual_departure_at_utc");

ALTER TABLE "vehicle_trip_logs" ADD CONSTRAINT "vehicle_trip_logs_vehicle_request_id_fkey" FOREIGN KEY ("vehicle_request_id") REFERENCES "vehicle_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "vehicle_trip_logs" ADD CONSTRAINT "vehicle_trip_logs_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_trip_logs" ADD CONSTRAINT "vehicle_trip_logs_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_trip_logs" ADD CONSTRAINT "vehicle_trip_logs_logged_by_user_id_fkey" FOREIGN KEY ("logged_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 6. Create Table: vehicle_fuel_logs
CREATE TABLE "vehicle_fuel_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "fuel_code" VARCHAR(48) NOT NULL,
  "vehicle_id" UUID NOT NULL,
  "vehicle_request_id" UUID,
  "trip_log_id" UUID,
  "driver_id" UUID,
  "fueled_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "fueled_date_local" VARCHAR(10) NOT NULL,
  "odometer_km" INTEGER NOT NULL,
  "liters" DECIMAL(10,2) NOT NULL,
  "unit_price" DECIMAL(12,2) NOT NULL,
  "total_cost" DECIMAL(14,2) NOT NULL,
  "fuel_type" "VehicleFuelType" NOT NULL,
  "station_name" VARCHAR(160),
  "receipt_file_id" UUID,
  "logged_by_user_id" UUID NOT NULL,
  "notes" VARCHAR(500),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "vehicle_fuel_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vehicle_fuel_logs_values_chk" CHECK (
    "odometer_km" >= 0 AND "liters" > 0 AND "unit_price" >= 0 AND "total_cost" >= 0
  )
);

CREATE UNIQUE INDEX "vehicle_fuel_logs_fuel_code_key" ON "vehicle_fuel_logs"("fuel_code");
CREATE INDEX "vehicle_fuel_logs_vehicle_fueled_idx" ON "vehicle_fuel_logs"("vehicle_id", "fueled_at_utc");
CREATE INDEX "vehicle_fuel_logs_fueled_date_idx" ON "vehicle_fuel_logs"("fueled_date_local");

ALTER TABLE "vehicle_fuel_logs" ADD CONSTRAINT "vehicle_fuel_logs_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_fuel_logs" ADD CONSTRAINT "vehicle_fuel_logs_vehicle_request_id_fkey" FOREIGN KEY ("vehicle_request_id") REFERENCES "vehicle_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_fuel_logs" ADD CONSTRAINT "vehicle_fuel_logs_trip_log_id_fkey" FOREIGN KEY ("trip_log_id") REFERENCES "vehicle_trip_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_fuel_logs" ADD CONSTRAINT "vehicle_fuel_logs_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_fuel_logs" ADD CONSTRAINT "vehicle_fuel_logs_receipt_file_id_fkey" FOREIGN KEY ("receipt_file_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_fuel_logs" ADD CONSTRAINT "vehicle_fuel_logs_logged_by_user_id_fkey" FOREIGN KEY ("logged_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 7. Create Table: vehicle_maintenance_logs
CREATE TABLE "vehicle_maintenance_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "maintenance_code" VARCHAR(48) NOT NULL,
  "vehicle_id" UUID NOT NULL,
  "maintenance_type" "VehicleMaintenanceType" NOT NULL,
  "status" "VehicleMaintenanceStatus" NOT NULL DEFAULT 'SCHEDULED',
  "scheduled_date_local" VARCHAR(10) NOT NULL,
  "completed_date_local" VARCHAR(10),
  "vendor_name" VARCHAR(160),
  "description_lo" VARCHAR(500) NOT NULL,
  "description_en" VARCHAR(500) NOT NULL,
  "odometer_km" INTEGER NOT NULL DEFAULT 0,
  "next_service_km" INTEGER,
  "next_service_date_local" VARCHAR(10),
  "cost_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "receipt_file_id" UUID,
  "created_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "vehicle_maintenance_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "vehicle_maintenance_logs_values_chk" CHECK (
    "odometer_km" >= 0
    AND "cost_amount" >= 0
    AND ("next_service_km" IS NULL OR "next_service_km" >= "odometer_km")
  )
);

CREATE UNIQUE INDEX "vehicle_maintenance_logs_maintenance_code_key" ON "vehicle_maintenance_logs"("maintenance_code");
CREATE INDEX "vehicle_maintenance_logs_vehicle_scheduled_idx" ON "vehicle_maintenance_logs"("vehicle_id", "scheduled_date_local");
CREATE INDEX "vehicle_maintenance_logs_status_scheduled_idx" ON "vehicle_maintenance_logs"("status", "scheduled_date_local");

ALTER TABLE "vehicle_maintenance_logs" ADD CONSTRAINT "vehicle_maintenance_logs_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "vehicle_maintenance_logs" ADD CONSTRAINT "vehicle_maintenance_logs_receipt_file_id_fkey" FOREIGN KEY ("receipt_file_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "vehicle_maintenance_logs" ADD CONSTRAINT "vehicle_maintenance_logs_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
