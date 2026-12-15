-- TASK 3a (Expand): Add dealType (ListingType) to bus_listings, equipment_listings, spare_parts,
-- and hasContract to bus_listings. Backfill from legacy columns, make legacy columns nullable,
-- and install BEFORE INSERT OR UPDATE triggers so old containers writing legacy columns keep working
-- during the deploy overlap. Drop nothing in 3a (contract/drop happens in 3b).

-- 1. bus_listings
ALTER TABLE "bus_listings" ADD COLUMN "dealType" "ListingType";
ALTER TABLE "bus_listings" ADD COLUMN "hasContract" BOOLEAN NOT NULL DEFAULT false;

UPDATE "bus_listings"
SET
  "dealType" = CASE "busListingType"::text
    WHEN 'BUS_RENT' THEN 'RENTAL'::"ListingType"
    ELSE 'SALE'::"ListingType"
  END,
  "hasContract" = ("busListingType"::text = 'BUS_SALE_WITH_CONTRACT')
WHERE "dealType" IS NULL;

ALTER TABLE "bus_listings" ALTER COLUMN "busListingType" DROP NOT NULL;
ALTER TABLE "bus_listings" ALTER COLUMN "dealType" SET DEFAULT 'SALE';
ALTER TABLE "bus_listings" ALTER COLUMN "dealType" SET NOT NULL;

CREATE INDEX "bus_listings_dealType_idx" ON "bus_listings"("dealType");

CREATE OR REPLACE FUNCTION sync_bus_deal_type_from_legacy() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."dealType" IS NULL THEN
      IF NEW."busListingType" IS NOT NULL THEN
        NEW."dealType" := CASE NEW."busListingType"::text
          WHEN 'BUS_RENT' THEN 'RENTAL'::"ListingType"
          ELSE 'SALE'::"ListingType"
        END;
        NEW."hasContract" := (NEW."busListingType"::text = 'BUS_SALE_WITH_CONTRACT');
      ELSE
        NEW."dealType" := 'SALE'::"ListingType";
      END IF;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW."busListingType" IS NOT NULL
       AND NEW."busListingType" IS DISTINCT FROM OLD."busListingType"
       AND NEW."dealType" IS NOT DISTINCT FROM OLD."dealType" THEN
      NEW."dealType" := CASE NEW."busListingType"::text
        WHEN 'BUS_RENT' THEN 'RENTAL'::"ListingType"
        ELSE 'SALE'::"ListingType"
      END;
      NEW."hasContract" := (NEW."busListingType"::text = 'BUS_SALE_WITH_CONTRACT');
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_bus_listings_sync_deal_type
BEFORE INSERT OR UPDATE ON "bus_listings"
FOR EACH ROW EXECUTE FUNCTION sync_bus_deal_type_from_legacy();

-- 2. equipment_listings
ALTER TABLE "equipment_listings" ADD COLUMN "dealType" "ListingType";

UPDATE "equipment_listings"
SET "dealType" = CASE "listingType"::text
  WHEN 'EQUIPMENT_RENT' THEN 'RENTAL'::"ListingType"
  WHEN 'EQUIPMENT_WANTED' THEN 'WANTED'::"ListingType"
  ELSE 'SALE'::"ListingType"
END
WHERE "dealType" IS NULL;

ALTER TABLE "equipment_listings" ALTER COLUMN "listingType" DROP NOT NULL;
ALTER TABLE "equipment_listings" ALTER COLUMN "dealType" SET DEFAULT 'SALE';
ALTER TABLE "equipment_listings" ALTER COLUMN "dealType" SET NOT NULL;

CREATE INDEX "equipment_listings_dealType_idx" ON "equipment_listings"("dealType");
CREATE INDEX "equipment_listings_equipmentType_dealType_status_createdAt_idx"
  ON "equipment_listings"("equipmentType", "dealType", "status", "createdAt" DESC);

CREATE OR REPLACE FUNCTION sync_equipment_deal_type_from_legacy() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."dealType" IS NULL THEN
      IF NEW."listingType" IS NOT NULL THEN
        NEW."dealType" := CASE NEW."listingType"::text
          WHEN 'EQUIPMENT_RENT' THEN 'RENTAL'::"ListingType"
          WHEN 'EQUIPMENT_WANTED' THEN 'WANTED'::"ListingType"
          ELSE 'SALE'::"ListingType"
        END;
      ELSE
        NEW."dealType" := 'SALE'::"ListingType";
      END IF;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW."listingType" IS NOT NULL
       AND NEW."listingType" IS DISTINCT FROM OLD."listingType"
       AND NEW."dealType" IS NOT DISTINCT FROM OLD."dealType" THEN
      NEW."dealType" := CASE NEW."listingType"::text
        WHEN 'EQUIPMENT_RENT' THEN 'RENTAL'::"ListingType"
        WHEN 'EQUIPMENT_WANTED' THEN 'WANTED'::"ListingType"
        ELSE 'SALE'::"ListingType"
      END;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_equipment_listings_sync_deal_type
BEFORE INSERT OR UPDATE ON "equipment_listings"
FOR EACH ROW EXECUTE FUNCTION sync_equipment_deal_type_from_legacy();

-- 3. spare_parts
ALTER TABLE "spare_parts" ADD COLUMN "dealType" "ListingType" NOT NULL DEFAULT 'SALE';
CREATE INDEX "spare_parts_dealType_idx" ON "spare_parts"("dealType");
