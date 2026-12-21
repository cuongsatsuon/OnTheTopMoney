CREATE TABLE "studio_characters" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"look" text NOT NULL,
	"voice" text DEFAULT '' NOT NULL,
	"consent_at" timestamp (3) with time zone,
	"angles" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "studio_product_sets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"images" jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "video_projects" ADD COLUMN "character_links" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "video_projects" ADD COLUMN "characters_based_on" text;--> statement-breakpoint
CREATE INDEX "studio_characters_updated_at_idx" ON "studio_characters" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "studio_product_sets_updated_at_idx" ON "studio_product_sets" USING btree ("updated_at");