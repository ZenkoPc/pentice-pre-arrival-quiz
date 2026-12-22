-- CreateEnum
CREATE TYPE "stay_update_status" AS ENUM ('pending', 'sent', 'failed');

-- CreateTable
CREATE TABLE "guest_stays" (
    "id" SERIAL NOT NULL,
    "reservation_ref" TEXT NOT NULL,
    "guest_ref" TEXT NOT NULL,
    "building_id" INTEGER NOT NULL,
    "stay_ends_on" DATE NOT NULL,
    "notified_version_id" INTEGER NOT NULL,
    "pre_arrival_sent_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guest_stays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stay_updates" (
    "id" SERIAL NOT NULL,
    "stay_id" INTEGER NOT NULL,
    "from_version_id" INTEGER NOT NULL,
    "to_version_id" INTEGER NOT NULL,
    "categories" "category"[],
    "sections" JSONB NOT NULL,
    "message" TEXT NOT NULL,
    "status" "stay_update_status" NOT NULL DEFAULT 'pending',
    "sent_at" TIMESTAMPTZ(6),
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stay_updates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "guest_stays_reservation_ref_key" ON "guest_stays"("reservation_ref");

-- CreateIndex
CREATE INDEX "guest_stays_building_id_stay_ends_on_idx" ON "guest_stays"("building_id", "stay_ends_on");

-- CreateIndex
CREATE INDEX "guest_stays_guest_ref_building_id_idx" ON "guest_stays"("guest_ref", "building_id");

-- CreateIndex
CREATE INDEX "stay_updates_status_idx" ON "stay_updates"("status");

-- CreateIndex
CREATE UNIQUE INDEX "stay_updates_stay_id_to_version_id_key" ON "stay_updates"("stay_id", "to_version_id");

-- AddForeignKey
ALTER TABLE "guest_stays" ADD CONSTRAINT "guest_stays_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guest_stays" ADD CONSTRAINT "guest_stays_notified_version_id_fkey" FOREIGN KEY ("notified_version_id") REFERENCES "ruleset_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stay_updates" ADD CONSTRAINT "stay_updates_stay_id_fkey" FOREIGN KEY ("stay_id") REFERENCES "guest_stays"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stay_updates" ADD CONSTRAINT "stay_updates_from_version_id_fkey" FOREIGN KEY ("from_version_id") REFERENCES "ruleset_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stay_updates" ADD CONSTRAINT "stay_updates_to_version_id_fkey" FOREIGN KEY ("to_version_id") REFERENCES "ruleset_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules Prisma cannot express (same style as the db_rules migration).
-- Prisma leaves array columns nullable.
ALTER TABLE "stay_updates"
  ADD CONSTRAINT "stay_updates_categories_not_null" CHECK ("categories" IS NOT NULL),
  -- An update is sent exactly when it has a sent_at.
  ADD CONSTRAINT "stay_updates_sent_at_matches_status"
    CHECK (("status" = 'sent') = ("sent_at" IS NOT NULL)),
  -- A failed update always says why.
  ADD CONSTRAINT "stay_updates_failure_reason_matches_status"
    CHECK (("status" = 'failed') = ("failure_reason" IS NOT NULL));
