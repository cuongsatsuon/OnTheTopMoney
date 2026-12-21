ALTER TABLE "video_jobs" DROP CONSTRAINT "video_jobs_duration_check";--> statement-breakpoint
ALTER TABLE "video_jobs" ADD COLUMN "kind" text DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "video_jobs" ADD COLUMN "scene_index" integer;--> statement-breakpoint
ALTER TABLE "video_jobs" ADD COLUMN "clips" jsonb;--> statement-breakpoint
ALTER TABLE "video_projects" ADD COLUMN "prompt_parts" jsonb;--> statement-breakpoint
ALTER TABLE "video_projects" ADD COLUMN "clips" jsonb DEFAULT '{"scenes":[]}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "video_jobs" ADD CONSTRAINT "video_jobs_kind_check" CHECK ("video_jobs"."kind" in ('full', 'scene', 'montage'));--> statement-breakpoint
ALTER TABLE "video_jobs" ADD CONSTRAINT "video_jobs_scene_index_check" CHECK (("video_jobs"."kind" = 'scene') = ("video_jobs"."scene_index" is not null));--> statement-breakpoint
ALTER TABLE "video_jobs" ADD CONSTRAINT "video_jobs_duration_check" CHECK (("video_jobs"."kind" = 'scene' and "video_jobs"."duration_sec" between 1 and 8) or ("video_jobs"."kind" <> 'scene' and "video_jobs"."duration_sec" in (5, 10, 15, 20, 30, 45, 60)));