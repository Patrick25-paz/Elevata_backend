-- Stock is held in batches, each with its own cost, and sold oldest first (FIFO).
-- Batches for stock already held are created the first time a product is used (see modules/inventory/stockBatches.js).
CREATE TABLE "StockBatch" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "purchaseId" TEXT,
    "source" TEXT NOT NULL,
    "unitCost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "quantity" DOUBLE PRECISION NOT NULL,
    "remaining" DOUBLE PRECISION NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockBatch_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StockBatch_productId_idx" ON "StockBatch"("productId");
CREATE INDEX "StockBatch_purchaseId_idx" ON "StockBatch"("purchaseId");

ALTER TABLE "StockBatch" ADD CONSTRAINT "StockBatch_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- What the sold units cost, saved with the sale so later purchases never change its profit.
ALTER TABLE "SaleTransactionItem" ADD COLUMN "costTotal" DOUBLE PRECISION;
ALTER TABLE "SaleTransactionItem" ADD COLUMN "costBatches" JSONB;

-- Sales recorded before batches existed: keep the cost that reports show for them today.
UPDATE "SaleTransactionItem" AS item
SET "costTotal" = item."quantity" * product."costPrice"
FROM "Product" AS product, "SaleTransaction" AS sale
WHERE item."productId" = product."id"
  AND sale."id" = item."saleId"
  AND sale."businessId" = product."businessId"
  AND product."costPrice" > 0
  AND COALESCE(item."details"->>'lineType', '') <> 'labour';
