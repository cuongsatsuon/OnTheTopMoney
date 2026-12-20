ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_feature_check";--> statement-breakpoint
ALTER TABLE "video_jobs" ADD COLUMN "brief" jsonb;--> statement-breakpoint
ALTER TABLE "video_jobs" ADD COLUMN "script" jsonb;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_feature_check" CHECK ("ai_usage"."feature" in ('autoreply', 'autoreply_test', 'inbox_suggest', 'compose_caption', 'campaign_generate', 'brand_sample', 'image_generate', 'contact_summary', 'image_prompt', 'studio_prompt', 'studio_script'));