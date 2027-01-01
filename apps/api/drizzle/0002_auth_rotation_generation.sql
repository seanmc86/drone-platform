ALTER TABLE "refresh_tokens" ADD COLUMN "used_generation" integer;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "rotation_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "refresh_tokens_session_unused_idx" ON "refresh_tokens" USING btree ("session_id") WHERE "refresh_tokens"."used_at" IS NULL;