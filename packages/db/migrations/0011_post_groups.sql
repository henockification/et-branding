ALTER TABLE "content_items" ADD COLUMN "group_id" uuid;--> statement-breakpoint
CREATE INDEX "content_items_group_id_idx" ON "content_items" USING btree ("group_id");