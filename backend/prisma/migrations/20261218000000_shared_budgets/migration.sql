-- Shared budgets: more than one Google account can sign in to the same budget. Each sign-in is now
-- a login linked to the budget (still the "users" table), and a budget can invite people by email.

-- CreateTable
CREATE TABLE "logins" (
    "id" UUID NOT NULL,
    "firebase_uid" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "email" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "logins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invites" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "invited_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invites_pkey" PRIMARY KEY ("id")
);

-- Every existing user keeps signing in to their own budget. The login reuses the user's id.
INSERT INTO "logins" ("id", "firebase_uid", "user_id", "email", "created_at")
SELECT "id", "firebase_uid", "id", "email", "created_at" FROM "users";

-- DropIndex
DROP INDEX "users_firebase_uid_key";

-- AlterTable
ALTER TABLE "users" DROP COLUMN "email",
DROP COLUMN "firebase_uid";

-- CreateIndex
CREATE UNIQUE INDEX "logins_firebase_uid_key" ON "logins"("firebase_uid");

-- CreateIndex
CREATE INDEX "logins_user_id_idx" ON "logins"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "invites_email_key" ON "invites"("email");

-- AddForeignKey
ALTER TABLE "logins" ADD CONSTRAINT "logins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
