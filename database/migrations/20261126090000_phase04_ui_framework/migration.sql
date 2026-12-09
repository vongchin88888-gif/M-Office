-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "module_code" VARCHAR(16) NOT NULL,
    "title_lo" VARCHAR(200) NOT NULL,
    "title_en" VARCHAR(200) NOT NULL,
    "message_lo" VARCHAR(500) NOT NULL,
    "message_en" VARCHAR(500) NOT NULL,
    "severity" "SecuritySeverity" NOT NULL DEFAULT 'LOW',
    "link_route" VARCHAR(200),
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_widget_preferences" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "module_code" VARCHAR(16) NOT NULL,
    "preferences_json" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "user_widget_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_user_id_is_read_created_at_idx" ON "notifications"("user_id", "is_read", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "user_widget_preferences_user_id_module_code_key" ON "user_widget_preferences"("user_id", "module_code");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_widget_preferences" ADD CONSTRAINT "user_widget_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
