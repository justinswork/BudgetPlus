-- An asset or loan can be closed (sold, paid off) and still keep its history.

-- AlterTable
ALTER TABLE "assets" ADD COLUMN     "closed" BOOLEAN NOT NULL DEFAULT false;

