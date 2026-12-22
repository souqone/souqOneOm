-- TASK 3b (Contract): drop the legacy bus and equipment deal-type columns, their enums,
-- indexes, and the 3a sync triggers and functions.
-- Safe during the Railway deploy overlap: the running container's Prisma client has not
-- read or written these columns since 3a.
-- No IF EXISTS and no CASCADE: every object exists in prod, so a surprise must fail the deploy.

DROP TRIGGER "trg_bus_listings_sync_deal_type" ON "bus_listings";
DROP FUNCTION "sync_bus_deal_type_from_legacy"();
DROP TRIGGER "trg_equipment_listings_sync_deal_type" ON "equipment_listings";
DROP FUNCTION "sync_equipment_deal_type_from_legacy"();

DROP INDEX "bus_listings_busListingType_idx";
DROP INDEX "equipment_listings_listingType_idx";
DROP INDEX "equipment_listings_equipmentType_listingType_status_created_idx";

ALTER TABLE "bus_listings" DROP COLUMN "busListingType";
ALTER TABLE "equipment_listings" DROP COLUMN "listingType";

DROP TYPE "BusListingType";
DROP TYPE "EquipmentListingType";
