CREATE TABLE "video_projects" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"brief" jsonb NOT NULL,
	"story" jsonb,
	"story_based_on" text,
	"script" jsonb,
	"script_based_on" text,
	"prompt" text,
	"prompt_based_on" text,
	"prompt_manual" boolean DEFAULT false NOT NULL,
	"approvals" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"story_versions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"script_versions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_usage" DROP CONSTRAINT "ai_usage_feature_check";--> statement-breakpoint
ALTER TABLE "video_jobs" ADD COLUMN "project_id" uuid;--> statement-breakpoint
CREATE INDEX "video_projects_updated_at_idx" ON "video_projects" USING btree ("updated_at");--> statement-breakpoint
ALTER TABLE "video_jobs" ADD CONSTRAINT "video_jobs_project_id_video_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."video_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "video_jobs_project_id_idx" ON "video_jobs" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_feature_check" CHECK ("ai_usage"."feature" in ('autoreply', 'autoreply_test', 'inbox_suggest', 'compose_caption', 'campaign_generate', 'brand_sample', 'image_generate', 'contact_summary', 'image_prompt', 'studio_prompt', 'studio_script', 'studio_story'));