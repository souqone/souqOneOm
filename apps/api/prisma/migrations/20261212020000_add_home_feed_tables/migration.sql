-- CreateEnum
CREATE TYPE "FeedSubjectType" AS ENUM ('USER', 'DEVICE');

-- AlterTable
ALTER TABLE "wilayas" ADD COLUMN     "latitude" DOUBLE PRECISION,
ADD COLUMN     "longitude" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "feed_items" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "sellerId" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "subKey" TEXT,
    "modelKey" TEXT,
    "governorateId" INTEGER,
    "wilayaId" INTEGER,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "price" DECIMAL(12,2),
    "imageCount" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "qualityScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "trustScore" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "popularityScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "baseScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "penaltyFlags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dedupeKey" TEXT,
    "isVisible" BOOLEAN NOT NULL DEFAULT false,
    "cardPayload" JSONB NOT NULL,
    "scoredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feed_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_daily_stats" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "detailOpens" INTEGER NOT NULL DEFAULT 0,
    "favorites" INTEGER NOT NULL DEFAULT 0,
    "chats" INTEGER NOT NULL DEFAULT 0,
    "contactTaps" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "listing_daily_stats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_interests" (
    "id" TEXT NOT NULL,
    "subjectType" "FeedSubjectType" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "dimension" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_interests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_search_events" (
    "id" TEXT NOT NULL,
    "subjectType" "FeedSubjectType" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "query" TEXT,
    "filters" JSONB,
    "section" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_search_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feed_device_links" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mergedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feed_device_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feed_personalization_settings" (
    "id" TEXT NOT NULL,
    "subjectType" "FeedSubjectType" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feed_personalization_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feed_seller_stats" (
    "userId" TEXT NOT NULL,
    "conversationsCount" INTEGER NOT NULL DEFAULT 0,
    "repliedCount" INTEGER NOT NULL DEFAULT 0,
    "replyRate" DOUBLE PRECISION,
    "medianReplyMinutes" DOUBLE PRECISION,
    "lastReplyAt" TIMESTAMP(3),
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feed_seller_stats_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "feed_items_isVisible_baseScore_idx" ON "feed_items"("isVisible", "baseScore" DESC);

-- CreateIndex
CREATE INDEX "feed_items_section_isVisible_baseScore_idx" ON "feed_items"("section", "isVisible", "baseScore" DESC);

-- CreateIndex
CREATE INDEX "feed_items_section_isVisible_publishedAt_idx" ON "feed_items"("section", "isVisible", "publishedAt" DESC);

-- CreateIndex
CREATE INDEX "feed_items_governorateId_idx" ON "feed_items"("governorateId");

-- CreateIndex
CREATE INDEX "feed_items_sellerId_idx" ON "feed_items"("sellerId");

-- CreateIndex
CREATE INDEX "feed_items_dedupeKey_idx" ON "feed_items"("dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "feed_items_entityType_entityId_key" ON "feed_items"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "listing_daily_stats_day_idx" ON "listing_daily_stats"("day");

-- CreateIndex
CREATE UNIQUE INDEX "listing_daily_stats_entityType_entityId_day_key" ON "listing_daily_stats"("entityType", "entityId", "day");

-- CreateIndex
CREATE INDEX "user_interests_subjectType_subjectId_idx" ON "user_interests"("subjectType", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "user_interests_subjectType_subjectId_dimension_key_key" ON "user_interests"("subjectType", "subjectId", "dimension", "key");

-- CreateIndex
CREATE INDEX "user_search_events_subjectType_subjectId_createdAt_idx" ON "user_search_events"("subjectType", "subjectId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "user_search_events_createdAt_idx" ON "user_search_events"("createdAt");

-- CreateIndex
CREATE INDEX "feed_device_links_userId_idx" ON "feed_device_links"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "feed_device_links_deviceId_userId_key" ON "feed_device_links"("deviceId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "feed_personalization_settings_subjectType_subjectId_key" ON "feed_personalization_settings"("subjectType", "subjectId");

-- AddForeignKey
ALTER TABLE "feed_device_links" ADD CONSTRAINT "feed_device_links_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feed_seller_stats" ADD CONSTRAINT "feed_seller_stats_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

