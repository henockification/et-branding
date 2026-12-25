CREATE TYPE "public"."ad_period" AS ENUM('day', 'month');--> statement-breakpoint
DROP INDEX "ad_insights_slice_key";--> statement-breakpoint
ALTER TABLE "ad_insights" ADD COLUMN "period" "ad_period" DEFAULT 'day' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ad_insights_slice_key" ON "ad_insights" USING btree ("org_id","platform","account_id","campaign_id","day","period","breakdown","key");