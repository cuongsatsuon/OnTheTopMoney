ALTER TABLE "media_assets" ADD COLUMN "extra_reference_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "video_projects" ADD COLUMN "storyboard" jsonb DEFAULT '{"frames":[]}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "media_assets_extra_reference_idx" ON "media_assets" USING gin ("extra_reference_ids");