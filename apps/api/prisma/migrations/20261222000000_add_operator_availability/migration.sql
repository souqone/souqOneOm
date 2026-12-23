-- Operators can mark themselves not available for work. Existing rows stay available.
ALTER TABLE "operator_listings" ADD COLUMN "isAvailableForWork" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX "operator_listings_status_isAvailableForWork_idx" ON "operator_listings"("status", "isAvailableForWork");
