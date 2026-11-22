-- Goals: a bucket can have an amount to save up to (and a date), and net worth can have a goal.

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN "target_cents" INTEGER,
ADD COLUMN "target_date" DATE;

-- AlterTable
ALTER TABLE "plan_settings" ADD COLUMN "net_worth_goal_cents" INTEGER,
ADD COLUMN "net_worth_goal_date" DATE;
