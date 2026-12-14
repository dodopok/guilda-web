DROP TABLE "liturgical_snapshots" CASCADE;--> statement-breakpoint
DROP TABLE "liturgy_templates" CASCADE;--> statement-breakpoint
DROP TABLE "script_blocks" CASCADE;--> statement-breakpoint
DROP TABLE "script_versions" CASCADE;--> statement-breakpoint
DROP TABLE "service_scripts" CASCADE;--> statement-breakpoint
DROP TABLE "songs" CASCADE;--> statement-breakpoint
DROP TABLE "template_blocks" CASCADE;--> statement-breakpoint
ALTER TABLE "churches" ADD COLUMN "liturgics_key" text;--> statement-breakpoint
ALTER TABLE "churches" ADD COLUMN "liturgics_key_hint" text;--> statement-breakpoint
ALTER TABLE "churches" ADD COLUMN "liturgics_linked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "duties" ADD COLUMN "part_keys" text[] DEFAULT ARRAY[]::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "liturgics_service_id" text;--> statement-breakpoint
ALTER TABLE "churches" DROP COLUMN "liturgical_prayer_book";--> statement-breakpoint
ALTER TABLE "churches" DROP COLUMN "liturgical_reading_type";--> statement-breakpoint
ALTER TABLE "duties" DROP COLUMN "in_script";