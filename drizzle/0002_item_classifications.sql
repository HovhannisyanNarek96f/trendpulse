CREATE TYPE "public"."category" AS ENUM('ai', 'devtools', 'software', 'security', 'infrastructure', 'hardware', 'science', 'gaming', 'business', 'other');--> statement-breakpoint
CREATE TABLE "item_classifications" (
	"item_id" integer PRIMARY KEY NOT NULL,
	"category" "category" NOT NULL,
	"confidence" real NOT NULL,
	"classifier" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"classified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "item_classifications" ADD CONSTRAINT "item_classifications_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_classifications_category_idx" ON "item_classifications" USING btree ("category","item_id");