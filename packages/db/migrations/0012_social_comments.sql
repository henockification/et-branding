CREATE TYPE "public"."comment_category" AS ENUM('answer', 'unsure', 'sensitive', 'spam', 'no_reply');--> statement-breakpoint
CREATE TYPE "public"."comment_platform" AS ENUM('facebook', 'instagram', 'linkedin', 'tiktok');--> statement-breakpoint
CREATE TYPE "public"."comment_status" AS ENUM('new', 'pending', 'held', 'replied', 'hidden', 'ignored', 'failed');--> statement-breakpoint
CREATE TABLE "social_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"org_id" uuid NOT NULL,
	"integration_id" uuid,
	"platform" "comment_platform" NOT NULL,
	"external_id" text NOT NULL,
	"post_external_id" text,
	"content_item_id" uuid,
	"parent_external_id" text,
	"author_id" text,
	"author_name" text,
	"message" text NOT NULL,
	"commented_at" timestamp with time zone,
	"category" "comment_category",
	"reason" text,
	"draft_reply" text,
	"reply" text,
	"reply_external_id" text,
	"auto_replied" boolean DEFAULT false NOT NULL,
	"status" "comment_status" DEFAULT 'new' NOT NULL,
	"replied_at" timestamp with time zone,
	"reviewed_by" uuid,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_content_item_id_content_items_id_fk" FOREIGN KEY ("content_item_id") REFERENCES "public"."content_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_comments" ADD CONSTRAINT "social_comments_reviewed_by_org_members_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."org_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "social_comments_platform_external_key" ON "social_comments" USING btree ("platform","external_id");--> statement-breakpoint
CREATE INDEX "social_comments_org_status_idx" ON "social_comments" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "social_comments_org_created_idx" ON "social_comments" USING btree ("org_id","created_at");