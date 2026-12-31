-- gen_random_uuid() is volatile, so every existing row gets its own value.
ALTER TABLE "progress_records" ADD COLUMN "cert_token" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "progress_cert_token_idx" ON "progress_records" USING btree ("cert_token");
