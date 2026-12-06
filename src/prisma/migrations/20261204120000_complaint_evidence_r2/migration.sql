-- Complaint evidence moves to Cloudflare R2: new rows keep only the object key.
-- Existing rows keep their bytes in "content", which is now optional.
ALTER TABLE "ComplaintEvidence" ALTER COLUMN "content" DROP NOT NULL;
ALTER TABLE "ComplaintEvidence" ADD COLUMN "storageKey" TEXT;
CREATE UNIQUE INDEX "ComplaintEvidence_storageKey_key" ON "ComplaintEvidence"("storageKey");
