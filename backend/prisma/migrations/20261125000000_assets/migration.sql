-- Assets: things owned or owed outside of accounts (a home, a mortgage), with dated values.

-- CreateEnum
CREATE TYPE "AssetKind" AS ENUM ('OWN', 'OWE');

-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "AssetKind" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_values" (
    "asset_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "value_cents" INTEGER NOT NULL,

    CONSTRAINT "asset_values_pkey" PRIMARY KEY ("asset_id","date")
);

-- CreateIndex
CREATE INDEX "assets_user_id_idx" ON "assets"("user_id");

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_values" ADD CONSTRAINT "asset_values_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

