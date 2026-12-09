CREATE TYPE "public"."publication_status" AS ENUM('publishing', 'published', 'failed');--> statement-breakpoint
CREATE TYPE "public"."publication_target" AS ENUM('facebook', 'instagram', 'linkedin', 'tiktok');--> statement-breakpoint
CREATE TABLE "post_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"org_id" uuid NOT NULL,
	"content_item_id" uuid NOT NULL,
	"integration_id" uuid,
	"target" "publication_target" NOT NULL,
	"status" "publication_status" NOT NULL,
	"external_id" text,
	"container_id" text,
	"permalink" text,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"attempted_at" timestamp with time zone,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "post_publications" ADD CONSTRAINT "post_publications_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_publications" ADD CONSTRAINT "post_publications_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_publications" ADD CONSTRAINT "post_publications_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "post_publications_org_id_idx" ON "post_publications" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "post_publications_item_target_key" ON "post_publications" USING btree ("content_item_id","target");