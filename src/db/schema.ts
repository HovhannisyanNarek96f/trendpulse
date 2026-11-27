import { sql } from "drizzle-orm";
import { index, integer, pgEnum, pgTable, real, serial, text, timestamp, uniqueIndex, vector } from "drizzle-orm/pg-core";

export const SOURCES = ["hackernews", "github"] as const;
export type Source = (typeof SOURCES)[number];

export const sourceEnum = pgEnum("source", SOURCES);

/** Topic categories (spec 002). Definitions live in src/classify/categories.ts. */
export const CATEGORIES = [
    "ai",
    "devtools",
    "software",
    "security",
    "infrastructure",
    "hardware",
    "science",
    "gaming",
    "business",
    "other",
] as const;
export type Category = (typeof CATEGORIES)[number];
export const categoryEnum = pgEnum("category", CATEGORIES);

export const RUN_STATUSES = ["running", "succeeded", "failed"] as const;
export const runStatusEnum = pgEnum("run_status", RUN_STATUSES);

/**
 * One row per item seen on a source. (source, external_id) is the natural key, so
 * re-ingesting the same item updates it instead of creating a duplicate.
 */
export const items = pgTable(
    "items",
    {
        id: serial("id").primaryKey(),
        source: sourceEnum("source").notNull(),
        externalId: text("external_id").notNull(),
        title: text("title").notNull(),
        url: text("url").notNull(),
        author: text("author"),
        score: integer("score").notNull().default(0),
        publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
        firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
        lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    },
    table => [
        uniqueIndex("items_source_external_id_uq").on(table.source, table.externalId),
        // Serves the feed query: ORDER BY published_at DESC, id DESC with keyset pagination.
        index("items_published_at_id_idx").on(table.publishedAt.desc(), table.id.desc()),
        index("items_source_published_at_idx").on(table.source, table.publishedAt.desc()),
        // Full-text search (spec 005). Queries must use the identical expression to hit this index.
        index("items_title_fts_idx").using("gin", sql`to_tsvector('english', ${table.title})`),
    ]
);

/** Audit log of ingestion runs: what ran, when, how much it fetched, and why it failed. */
export const ingestRuns = pgTable(
    "ingest_runs",
    {
        id: serial("id").primaryKey(),
        source: sourceEnum("source").notNull(),
        status: runStatusEnum("status").notNull().default("running"),
        startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
        finishedAt: timestamp("finished_at", { withTimezone: true }),
        fetched: integer("fetched").notNull().default(0),
        upserted: integer("upserted").notNull().default(0),
        /** Upstream records that failed validation. A rising ratio means the API changed under us. */
        skipped: integer("skipped").notNull().default(0),
        error: text("error"),
    },
    table => [index("ingest_runs_source_started_at_idx").on(table.source, table.startedAt.desc())]
);

/**
 * The current classification of an item. `classifier` identifies what produced it
 * (e.g. "openai:gpt-4.1-mini:v1"), so a model or prompt change re-classifies automatically.
 */
export const itemClassifications = pgTable(
    "item_classifications",
    {
        itemId: integer("item_id")
            .primaryKey()
            .references(() => items.id, { onDelete: "cascade" }),
        category: categoryEnum("category").notNull(),
        confidence: real("confidence").notNull(),
        classifier: text("classifier").notNull(),
        inputTokens: integer("input_tokens"),
        outputTokens: integer("output_tokens"),
        classifiedAt: timestamp("classified_at", { withTimezone: true }).notNull().defaultNow(),
    },
    table => [index("item_classifications_category_idx").on(table.category, table.itemId)]
);

/** all-MiniLM-L6-v2 output size (spec 003). Changing the model's dimensions needs a migration. */
export const EMBEDDING_DIMENSIONS = 384;

/** One embedding per item (title text). `model` lets a model change re-embed automatically. */
export const itemEmbeddings = pgTable(
    "item_embeddings",
    {
        itemId: integer("item_id")
            .primaryKey()
            .references(() => items.id, { onDelete: "cascade" }),
        model: text("model").notNull(),
        embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
        embeddedAt: timestamp("embedded_at", { withTimezone: true }).notNull().defaultNow(),
    },
    // HNSW: approximate nearest neighbours, no training step, good recall; cosine because vectors are normalized.
    table => [index("item_embeddings_hnsw_idx").using("hnsw", table.embedding.op("vector_cosine_ops"))]
);

export type Item = typeof items.$inferSelect;
export type NewItem = typeof items.$inferInsert;
export type IngestRun = typeof ingestRuns.$inferSelect;
export type ItemClassification = typeof itemClassifications.$inferSelect;
