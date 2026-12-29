-- Similar ads: the deal type of a feed row, and what is shown and opened in the similar row.
-- CreateEnum
CREATE TYPE "SimilarAction" AS ENUM ('IMPRESSION', 'OPEN', 'CONTACT');

-- AlterTable
ALTER TABLE "feed_items" ADD COLUMN     "dealType" TEXT;

-- The stored card already holds it, so the existing rows are filled here.
UPDATE "feed_items" SET "dealType" = "cardPayload"->>'dealType';

-- CreateTable
CREATE TABLE "similar_servings" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "similar_servings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "similar_events" (
    "id" TEXT NOT NULL,
    "servingId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "position" INTEGER,
    "action" "SimilarAction" NOT NULL,
    "viewerKey" TEXT,
    "at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "similar_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_view_log" (
    "viewerKey" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "day" DATE NOT NULL,

    CONSTRAINT "listing_view_log_pkey" PRIMARY KEY ("viewerKey","entityType","entityId","day")
);

-- CreateIndex
CREATE INDEX "similar_servings_createdAt_idx" ON "similar_servings"("createdAt");

-- CreateIndex
CREATE INDEX "similar_events_at_idx" ON "similar_events"("at");

-- CreateIndex
CREATE INDEX "similar_events_viewerKey_idx" ON "similar_events"("viewerKey");

-- CreateIndex
CREATE INDEX "similar_events_action_entityType_entityId_at_idx" ON "similar_events"("action", "entityType", "entityId", "at");

-- CreateIndex
CREATE INDEX "listing_view_log_entityType_entityId_day_idx" ON "listing_view_log"("entityType", "entityId", "day");

-- CreateIndex
CREATE INDEX "listing_view_log_day_idx" ON "listing_view_log"("day");

-- CreateIndex
CREATE INDEX "feed_items_section_dealType_isVisible_subKey_idx" ON "feed_items"("section", "dealType", "isVisible", "subKey");

