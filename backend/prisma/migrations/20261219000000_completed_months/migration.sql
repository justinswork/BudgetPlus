-- Months the user has marked complete: every transaction is in and categorized.

-- CreateTable
CREATE TABLE "completed_months" (
    "user_id" UUID NOT NULL,
    "month" CHAR(7) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "completed_months_pkey" PRIMARY KEY ("user_id","month")
);

-- AddForeignKey
ALTER TABLE "completed_months" ADD CONSTRAINT "completed_months_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
