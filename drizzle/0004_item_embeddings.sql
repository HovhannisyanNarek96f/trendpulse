CREATE TABLE "item_embeddings" (
	"item_id" integer PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"embedding" vector(384) NOT NULL,
	"embedded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "item_embeddings" ADD CONSTRAINT "item_embeddings_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_embeddings_hnsw_idx" ON "item_embeddings" USING hnsw ("embedding" vector_cosine_ops);