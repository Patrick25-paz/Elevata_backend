-- A business can do several things inside its sector group (multi-select at registration).
-- businessSubType stays as the main one (first selected) and drives the template.
ALTER TABLE "Business" ADD COLUMN "businessSubTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "Business"
SET "businessSubTypes" = ARRAY["businessSubType"]
WHERE "businessSubType" IS NOT NULL;
