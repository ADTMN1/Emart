-- Add profit_tiers table for admin-configurable marketplace profit rates
CREATE TABLE "profit_tiers" (
  "id" TEXT NOT NULL PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "minAmount" DOUBLE PRECISION NOT NULL,
  "maxAmount" DOUBLE PRECISION,
  "rate" DOUBLE PRECISION NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "profit_tiers_isActive_idx" ON "profit_tiers"("isActive");
CREATE INDEX "profit_tiers_minAmount_idx" ON "profit_tiers"("minAmount");

-- Seed default tiers matching the previous hardcoded rates:
-- < 5,000   -> 15%
-- 5,000-10k -> 20%
-- 10k-20k   -> 25%
-- 20k+      -> 30%
INSERT INTO "profit_tiers" ("id", "minAmount", "maxAmount", "rate", "isActive", "createdAt", "updatedAt")
VALUES
  (gen_random_uuid()::text, 0, 5000, 0.15, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 5000, 10000, 0.20, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 10000, 20000, 0.25, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 20000, NULL, 0.30, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
