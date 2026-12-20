CREATE TABLE "video_jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"idea" text,
	"prompt" text NOT NULL,
	"aspect" text NOT NULL,
	"duration_sec" integer NOT NULL,
	"reference_asset_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error_code" text,
	"videos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp (3) with time zone,
	"finished_at" timestamp (3) with time zone,
	CONSTRAINT "video_jobs_status_check" CHECK ("video_jobs"."status" in ('queued', 'running', 'done', 'failed')),
	CONSTRAINT "video_jobs_aspect_check" CHECK ("video_jobs"."aspect" in ('9:16', '1:1', '16:9')),
	CONSTRAINT "video_jobs_duration_check" CHECK ("video_jobs"."duration_sec" in (5, 10, 15)),
	CONSTRAINT "video_jobs_error_code_check" CHECK (("video_jobs"."status" = 'failed') = ("video_jobs"."error_code" is not null))
);
--> statement-breakpoint
ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_feature_check";--> statement-breakpoint
CREATE INDEX "video_jobs_created_at_idx" ON "video_jobs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "video_jobs_status_idx" ON "video_jobs" USING btree ("status");--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_feature_check" CHECK ("ai_usage"."feature" in ('autoreply', 'autoreply_test', 'inbox_suggest', 'compose_caption', 'campaign_generate', 'brand_sample', 'image_generate', 'contact_summary', 'image_prompt', 'studio_prompt'));