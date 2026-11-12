CREATE TYPE "public"."brand_asset_kind" AS ENUM('logo', 'photo', 'pattern');--> statement-breakpoint
CREATE TYPE "public"."content_format" AS ENUM('text', 'image', 'video');--> statement-breakpoint
CREATE TABLE "brand_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"org_id" uuid NOT NULL,
	"kind" "brand_asset_kind" NOT NULL,
	"key" text NOT NULL,
	"mime" text NOT NULL,
	"width" integer,
	"height" integer,
	"label" text,
	"created_by" text
);
--> statement-breakpoint
ALTER TABLE "marketing_generations" ALTER COLUMN "product_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "brand_profiles" ADD COLUMN "posting" jsonb;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "format" "content_format" DEFAULT 'text' NOT NULL;--> statement-breakpoint
ALTER TABLE "content_items" ADD COLUMN "visual_brief" jsonb;--> statement-breakpoint
ALTER TABLE "marketing_generations" ADD COLUMN "content_item_id" uuid;--> statement-breakpoint
ALTER TABLE "brand_assets" ADD CONSTRAINT "brand_assets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "brand_assets" ADD CONSTRAINT "brand_assets_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "brand_assets_org_idx" ON "brand_assets" USING btree ("org_id","kind");--> statement-breakpoint
ALTER TABLE "marketing_generations" ADD CONSTRAINT "marketing_generations_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_items_org_planned_idx" ON "content_items" USING btree ("org_id","planned_for");--> statement-breakpoint
CREATE INDEX "marketing_generations_content_idx" ON "marketing_generations" USING btree ("content_item_id");