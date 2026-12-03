ALTER TABLE "users" ALTER COLUMN "currency" SET DEFAULT 'auto';--> statement-breakpoint
ALTER TABLE "manual_subscriptions" ADD COLUMN "currency" text;--> statement-breakpoint
-- Nobody could pick a currency before, so the old default becomes "follow my charges".
UPDATE "users" SET "currency" = 'auto' WHERE "currency" = 'USD';