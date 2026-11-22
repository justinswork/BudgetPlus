-- The Plan tab's saved settings, starting with the paycheck calculator.

-- CreateTable
CREATE TABLE "plan_settings" (
    "user_id" UUID NOT NULL,
    "paycheck" JSONB,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plan_settings_pkey" PRIMARY KEY ("user_id")
);

-- AddForeignKey
ALTER TABLE "plan_settings" ADD CONSTRAINT "plan_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
