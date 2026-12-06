-- Revenue-model details on sales (project & stage, rental period, job card, trip...) and line types
ALTER TABLE "SaleTransaction" ADD COLUMN "details" JSONB;
ALTER TABLE "SaleTransactionItem" ADD COLUMN "details" JSONB;
