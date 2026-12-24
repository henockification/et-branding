CREATE TYPE "public"."boost_objective" AS ENUM('reach', 'engagement');--> statement-breakpoint
CREATE TYPE "public"."boost_status" AS ENUM('proposed', 'launching', 'active', 'paused', 'finished', 'failed', 'discarded');--> statement-breakpoint
CREATE TABLE "ad_boosts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"org_id" uuid NOT NULL,
	"platform" "ad_platform" NOT NULL,
	"account_id" text NOT NULL,
	"content_item_id" uuid,
	"post_target" text NOT NULL,
	"post_external_id" text NOT NULL,
	"objective" "boost_objective" NOT NULL,
	"daily_budget" double precision NOT NULL,
	"currency" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"max_spend" double precision NOT NULL,
	"audience" jsonb NOT NULL,
	"status" "boost_status" DEFAULT 'proposed' NOT NULL,
	"platform_status" text,
	"campaign_id" text,
	"ad_set_id" text,
	"creative_id" text,
	"ad_id" text,
	"error" text,
	"proposed_by" uuid,
	"launched_by" uuid,
	"launched_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ad_boosts" ADD CONSTRAINT "ad_boosts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_boosts" ADD CONSTRAINT "ad_boosts_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_boosts" ADD CONSTRAINT "ad_boosts_proposed_by_org_members_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."org_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_boosts" ADD CONSTRAINT "ad_boosts_launched_by_org_members_id_fk" FOREIGN KEY ("launched_by") REFERENCES "public"."org_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ad_boosts_org_created_idx" ON "ad_boosts" USING btree ("org_id","created_at");