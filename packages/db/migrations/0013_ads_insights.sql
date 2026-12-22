CREATE TYPE "public"."ad_breakdown" AS ENUM('total', 'age_gender', 'country', 'region', 'placement', 'device');--> statement-breakpoint
CREATE TYPE "public"."ad_platform" AS ENUM('meta', 'tiktok', 'linkedin');--> statement-breakpoint
ALTER TYPE "public"."module_key" ADD VALUE 'ads';--> statement-breakpoint
CREATE TABLE "ad_advice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"org_id" uuid NOT NULL,
	"week_of" date NOT NULL,
	"goal" text NOT NULL,
	"advice" jsonb NOT NULL,
	"model_id" text,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ad_insights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"org_id" uuid NOT NULL,
	"integration_id" uuid,
	"platform" "ad_platform" NOT NULL,
	"account_id" text NOT NULL,
	"campaign_id" text NOT NULL,
	"campaign_name" text,
	"objective" text,
	"day" date NOT NULL,
	"breakdown" "ad_breakdown" NOT NULL,
	"key" text DEFAULT '' NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"reach" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"spend" double precision DEFAULT 0 NOT NULL,
	"actions" jsonb
);
--> statement-breakpoint
ALTER TABLE "ad_advice" ADD CONSTRAINT "ad_advice_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_insights" ADD CONSTRAINT "ad_insights_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_insights" ADD CONSTRAINT "ad_insights_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ad_advice_org_created_idx" ON "ad_advice" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ad_insights_slice_key" ON "ad_insights" USING btree ("org_id","platform","account_id","campaign_id","day","breakdown","key");--> statement-breakpoint
CREATE INDEX "ad_insights_org_day_idx" ON "ad_insights" USING btree ("org_id","day");