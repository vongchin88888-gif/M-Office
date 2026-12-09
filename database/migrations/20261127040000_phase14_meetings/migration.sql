-- Phase 14: Meeting and Room Booking (M10)

CREATE TYPE "MeetingBookingStatus" AS ENUM ('PENDING_APPROVAL', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'REJECTED');
CREATE TYPE "MeetingMode" AS ENUM ('IN_PERSON', 'HYBRID', 'VIRTUAL');
CREATE TYPE "MeetingRecurrenceRule" AS ENUM ('NONE', 'DAILY', 'WEEKLY', 'MONTHLY');
CREATE TYPE "MeetingAttendeeRole" AS ENUM ('ORGANIZER', 'REQUIRED', 'OPTIONAL');
CREATE TYPE "MeetingRsvpStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'TENTATIVE');
CREATE TYPE "MeetingMinutesStatus" AS ENUM ('DRAFT', 'PUBLISHED');

CREATE TABLE "meeting_rooms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "room_code" VARCHAR(48) NOT NULL,
    "name_lo" VARCHAR(200) NOT NULL,
    "name_en" VARCHAR(200) NOT NULL,
    "location_lo" VARCHAR(200) NOT NULL,
    "location_en" VARCHAR(200) NOT NULL,
    "floor" VARCHAR(64),
    "capacity" INTEGER NOT NULL DEFAULT 10,
    "equipment_json" JSONB NOT NULL DEFAULT '[]',
    "description_lo" VARCHAR(1000),
    "description_en" VARCHAR(1000),
    "requires_approval" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),
    CONSTRAINT "meeting_rooms_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "meeting_rooms_capacity_chk" CHECK ("capacity" >= 1)
);

CREATE TABLE "meeting_series" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "series_code" VARCHAR(48) NOT NULL,
    "room_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "organizer_user_id" UUID NOT NULL,
    "organizer_employee_id" UUID,
    "title_lo" VARCHAR(255) NOT NULL,
    "title_en" VARCHAR(255) NOT NULL,
    "meeting_mode" "MeetingMode" NOT NULL DEFAULT 'IN_PERSON',
    "video_link" VARCHAR(500),
    "recurrence_rule" "MeetingRecurrenceRule" NOT NULL DEFAULT 'NONE',
    "recurrence_interval" INTEGER NOT NULL DEFAULT 1,
    "recurrence_end_date" DATE,
    "start_time_local" VARCHAR(5) NOT NULL,
    "end_time_local" VARCHAR(5) NOT NULL,
    "timezone" VARCHAR(48) NOT NULL DEFAULT 'Asia/Vientiane',
    "is_cancelled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "meeting_series_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "meeting_series_interval_chk" CHECK ("recurrence_interval" >= 1)
);

CREATE TABLE "room_bookings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_code" VARCHAR(48) NOT NULL,
    "room_id" UUID NOT NULL,
    "series_id" UUID,
    "occurrence_index" INTEGER NOT NULL DEFAULT 1,
    "occurrence_date_local" VARCHAR(10) NOT NULL,
    "is_exception_override" BOOLEAN NOT NULL DEFAULT false,
    "rescheduled_from_start_utc" TIMESTAMPTZ(6),
    "department_id" UUID NOT NULL,
    "organizer_user_id" UUID NOT NULL,
    "organizer_employee_id" UUID,
    "title_lo" VARCHAR(255) NOT NULL,
    "title_en" VARCHAR(255) NOT NULL,
    "meeting_mode" "MeetingMode" NOT NULL DEFAULT 'IN_PERSON',
    "video_link" VARCHAR(500),
    "start_at_utc" TIMESTAMPTZ(6) NOT NULL,
    "end_at_utc" TIMESTAMPTZ(6) NOT NULL,
    "expected_attendees" INTEGER NOT NULL DEFAULT 1,
    "status" "MeetingBookingStatus" NOT NULL DEFAULT 'CONFIRMED',
    "workflow_instance_id" UUID,
    "cancellation_reason" VARCHAR(500),
    "cancelled_at_utc" TIMESTAMPTZ(6),
    "cancelled_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),
    CONSTRAINT "room_bookings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "room_bookings_time_window_chk" CHECK ("end_at_utc" > "start_at_utc"),
    CONSTRAINT "room_bookings_expected_attendees_chk" CHECK ("expected_attendees" >= 1)
);

CREATE TABLE "meetings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_id" UUID NOT NULL,
    "chairperson_employee_id" UUID,
    "chairperson_user_id" UUID,
    "agenda_markdown" TEXT,
    "agenda_items_json" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "meetings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "meeting_attendees" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "meeting_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "user_id" UUID,
    "role" "MeetingAttendeeRole" NOT NULL DEFAULT 'REQUIRED',
    "rsvp_status" "MeetingRsvpStatus" NOT NULL DEFAULT 'PENDING',
    "rsvp_note" VARCHAR(300),
    "rsvp_responded_at_utc" TIMESTAMPTZ(6),
    "attended" BOOLEAN,
    "attendance_marked_at_utc" TIMESTAMPTZ(6),
    "invited_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "meeting_attendees_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "meeting_minutes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "meeting_id" UUID NOT NULL,
    "summary_lo" TEXT,
    "summary_en" TEXT,
    "decisions_json" JSONB NOT NULL DEFAULT '[]',
    "status" "MeetingMinutesStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at_utc" TIMESTAMPTZ(6),
    "published_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "meeting_minutes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "meeting_attachments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "meeting_id" UUID NOT NULL,
    "file_object_id" UUID NOT NULL,
    "label" VARCHAR(160) NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "meeting_attachments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "meeting_action_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "meeting_id" UUID NOT NULL,
    "title_lo" VARCHAR(255) NOT NULL,
    "title_en" VARCHAR(255) NOT NULL,
    "description_lo" VARCHAR(2000),
    "description_en" VARCHAR(2000),
    "assignee_employee_id" UUID,
    "due_date" DATE,
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "linked_task_id" UUID,
    "linked_task_code" VARCHAR(48),
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "meeting_action_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "meeting_rooms_room_code_key" ON "meeting_rooms"("room_code");
CREATE INDEX "meeting_rooms_is_active_deleted_at_idx" ON "meeting_rooms"("is_active", "deleted_at");

CREATE UNIQUE INDEX "meeting_series_series_code_key" ON "meeting_series"("series_code");
CREATE INDEX "meeting_series_room_id_is_cancelled_idx" ON "meeting_series"("room_id", "is_cancelled");

CREATE UNIQUE INDEX "room_bookings_booking_code_key" ON "room_bookings"("booking_code");
CREATE INDEX "room_bookings_room_id_start_at_utc_end_at_utc_status_idx" ON "room_bookings"("room_id", "start_at_utc", "end_at_utc", "status");
CREATE INDEX "room_bookings_department_id_start_at_utc_status_idx" ON "room_bookings"("department_id", "start_at_utc", "status");
CREATE INDEX "room_bookings_organizer_user_id_start_at_utc_idx" ON "room_bookings"("organizer_user_id", "start_at_utc");
CREATE INDEX "room_bookings_series_id_occurrence_index_idx" ON "room_bookings"("series_id", "occurrence_index");

CREATE UNIQUE INDEX "meetings_booking_id_key" ON "meetings"("booking_id");

CREATE UNIQUE INDEX "meeting_attendees_meeting_id_employee_id_key" ON "meeting_attendees"("meeting_id", "employee_id");
CREATE INDEX "meeting_attendees_user_id_rsvp_status_idx" ON "meeting_attendees"("user_id", "rsvp_status");
CREATE INDEX "meeting_attendees_employee_id_idx" ON "meeting_attendees"("employee_id");

CREATE UNIQUE INDEX "meeting_minutes_meeting_id_key" ON "meeting_minutes"("meeting_id");

CREATE INDEX "meeting_attachments_meeting_id_idx" ON "meeting_attachments"("meeting_id");

CREATE UNIQUE INDEX "meeting_action_items_linked_task_id_key" ON "meeting_action_items"("linked_task_id");
CREATE INDEX "meeting_action_items_meeting_id_idx" ON "meeting_action_items"("meeting_id");
CREATE INDEX "meeting_action_items_assignee_employee_id_idx" ON "meeting_action_items"("assignee_employee_id");

ALTER TABLE "meeting_rooms" ADD CONSTRAINT "meeting_rooms_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "meeting_rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_organizer_user_id_fkey" FOREIGN KEY ("organizer_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "meeting_series" ADD CONSTRAINT "meeting_series_organizer_employee_id_fkey" FOREIGN KEY ("organizer_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "room_bookings" ADD CONSTRAINT "room_bookings_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "meeting_rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "room_bookings" ADD CONSTRAINT "room_bookings_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "meeting_series"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "room_bookings" ADD CONSTRAINT "room_bookings_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "room_bookings" ADD CONSTRAINT "room_bookings_organizer_user_id_fkey" FOREIGN KEY ("organizer_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "room_bookings" ADD CONSTRAINT "room_bookings_organizer_employee_id_fkey" FOREIGN KEY ("organizer_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "room_bookings" ADD CONSTRAINT "room_bookings_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "meetings" ADD CONSTRAINT "meetings_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "room_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_chairperson_employee_id_fkey" FOREIGN KEY ("chairperson_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_chairperson_user_id_fkey" FOREIGN KEY ("chairperson_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_meeting_id_fkey" FOREIGN KEY ("meeting_id") REFERENCES "meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "meeting_minutes" ADD CONSTRAINT "meeting_minutes_meeting_id_fkey" FOREIGN KEY ("meeting_id") REFERENCES "meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "meeting_minutes" ADD CONSTRAINT "meeting_minutes_published_by_user_id_fkey" FOREIGN KEY ("published_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "meeting_minutes" ADD CONSTRAINT "meeting_minutes_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "meeting_attachments" ADD CONSTRAINT "meeting_attachments_meeting_id_fkey" FOREIGN KEY ("meeting_id") REFERENCES "meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "meeting_attachments" ADD CONSTRAINT "meeting_attachments_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "meeting_attachments" ADD CONSTRAINT "meeting_attachments_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "meeting_action_items" ADD CONSTRAINT "meeting_action_items_meeting_id_fkey" FOREIGN KEY ("meeting_id") REFERENCES "meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "meeting_action_items" ADD CONSTRAINT "meeting_action_items_assignee_employee_id_fkey" FOREIGN KEY ("assignee_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "meeting_action_items" ADD CONSTRAINT "meeting_action_items_linked_task_id_fkey" FOREIGN KEY ("linked_task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "meeting_action_items" ADD CONSTRAINT "meeting_action_items_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
