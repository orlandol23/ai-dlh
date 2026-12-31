CREATE TABLE "review_cards" (
	"module_id" integer NOT NULL,
	"question_index" integer NOT NULL,
	"due_at" timestamp NOT NULL,
	"last_review_at" timestamp NOT NULL,
	"memory" jsonb NOT NULL,
	CONSTRAINT "review_cards_module_id_question_index_pk" PRIMARY KEY("module_id","question_index")
);
--> statement-breakpoint
ALTER TABLE "review_cards" ADD CONSTRAINT "review_cards_module_id_modules_id_fk" FOREIGN KEY ("module_id") REFERENCES "public"."modules"("id") ON DELETE cascade ON UPDATE no action;