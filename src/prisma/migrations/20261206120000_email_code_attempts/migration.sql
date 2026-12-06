-- Counts wrong guesses so an emailed code is discarded after a few failures.
ALTER TABLE "EmailVerification" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
