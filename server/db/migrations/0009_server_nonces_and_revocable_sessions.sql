ALTER TABLE "users" ADD COLUMN "token_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- A row used to mean "consumed" and now means "issued", so used_at starts empty
-- and is filled in by the login that spends it. Every existing row was consumed
-- and already has it set, so none of them can be used to log in again.
ALTER TABLE "auth_nonces" ADD COLUMN "issued_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "auth_nonces" ALTER COLUMN "used_at" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "auth_nonces" ALTER COLUMN "used_at" DROP NOT NULL;--> statement-breakpoint
DROP INDEX "auth_nonces_used_at_idx";--> statement-breakpoint
CREATE INDEX "auth_nonces_issued_at_idx" ON "auth_nonces" USING btree ("issued_at");
