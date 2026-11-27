import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import * as schema from "../src/db/schema";
import { classifyPending } from "../src/classify/run";
import type { Classifier } from "../src/classify/types";
import { createHashingEmbedder } from "../src/embeddings/hashing";
import { embedPending } from "../src/embeddings/run";
import { runIngest } from "../src/ingest/run";
import { decodeCursor, encodeCursor, listItems, upsertItems } from "../src/items/repository";
import { getItem, nearestItems, similarItems } from "../src/items/similar";
import type { NormalizedItem } from "../src/sources/types";

// Real Postgres (PGlite, in-process WASM) with the real migrations: no Docker needed.
let client: PGlite;
let db: Db;

beforeAll(async () => {
    client = new PGlite({ extensions: { vector } });
    db = drizzle(client, { schema }) as unknown as Db;
    await migrate(drizzle(client), { migrationsFolder: "drizzle" });
});

afterAll(async () => {
    await client.close();
});

beforeEach(async () => {
    await client.exec("TRUNCATE items, ingest_runs, item_classifications, item_embeddings RESTART IDENTITY CASCADE");
});

const item = (n: number, overrides: Partial<NormalizedItem> = {}): NormalizedItem => ({
    source: "hackernews",
    externalId: String(n),
    title: `Story ${n}`,
    url: `https://example.com/${n}`,
    author: "alice",
    score: n,
    publishedAt: new Date(Date.UTC(2026, 10, 1, 0, n)),
    ...overrides,
});

describe("upsertItems", () => {
    it("is idempotent: re-ingesting updates rows instead of duplicating them", async () => {
        await upsertItems(db, [item(1), item(2)]);
        await upsertItems(db, [item(1, { score: 999, title: "Story 1 (updated)" }), item(2)]);

        const rows = await db.select().from(schema.items);
        expect(rows).toHaveLength(2);
        const one = rows.find(r => r.externalId === "1")!;
        expect(one.score).toBe(999);
        expect(one.title).toBe("Story 1 (updated)");
        expect(one.lastSeenAt.getTime()).toBeGreaterThanOrEqual(one.firstSeenAt.getTime());
    });

    it("tolerates duplicates inside one batch", async () => {
        await expect(upsertItems(db, [item(1), item(1, { score: 5 })])).resolves.toBe(1);
    });

    it("treats the same external id on different sources as different items", async () => {
        await upsertItems(db, [item(1), item(1, { source: "github" })]);
        expect(await db.select().from(schema.items)).toHaveLength(2);
    });
});

describe("listItems (keyset pagination)", () => {
    it("walks all pages newest-first with no gaps or repeats", async () => {
        await upsertItems(
            db,
            Array.from({ length: 25 }, (_, i) => item(i + 1))
        );

        const seen: string[] = [];
        let cursor = null;
        for (let pages = 0; pages < 10; pages++) {
            const page = await listItems(db, { cursor, limit: 10 });
            seen.push(...page.items.map(r => r.externalId));
            if (!page.nextCursor) break;
            cursor = decodeCursor(page.nextCursor);
        }

        expect(seen).toEqual(Array.from({ length: 25 }, (_, i) => String(25 - i)));
    });

    it("breaks ties on identical timestamps by id", async () => {
        const sameTime = new Date("2026-11-01T00:00:00Z");
        await upsertItems(db, [1, 2, 3].map(n => item(n, { publishedAt: sameTime })));

        const first = await listItems(db, { limit: 2 });
        const second = await listItems(db, { limit: 2, cursor: decodeCursor(first.nextCursor!) });
        expect([...first.items, ...second.items].map(r => r.id)).toEqual([3, 2, 1]);
        expect(second.nextCursor).toBeNull();
    });

    it("filters by source", async () => {
        await upsertItems(db, [item(1), item(2, { source: "github" })]);
        const page = await listItems(db, { source: "github", limit: 10 });
        expect(page.items.map(r => r.source)).toEqual(["github"]);
    });

    it("round-trips cursors and rejects garbage", () => {
        const cursor = encodeCursor({ publishedAt: new Date("2026-11-01T00:00:00Z"), id: 7 });
        expect(decodeCursor(cursor)).toEqual({ publishedAt: "2026-11-01T00:00:00.000Z", id: 7 });
        expect(decodeCursor("not-a-cursor")).toBeNull();
        expect(decodeCursor(Buffer.from('{"publishedAt":"x","id":-1}').toString("base64url"))).toBeNull();
    });
});

describe("runIngest", () => {
    it("records a successful run with counts", async () => {
        const result = await runIngest(db, "hackernews", async () => ({ items: [item(1), item(2)], skipped: 1 }), {
            now: new Date(),
        });
        expect(result).toMatchObject({ status: "succeeded", fetched: 2, upserted: 2, skipped: 1 });

        const [run] = await db.select().from(schema.ingestRuns);
        expect(run).toMatchObject({ status: "succeeded", fetched: 2, upserted: 2, skipped: 1, error: null });
        expect(run!.finishedAt).not.toBeNull();
    });

    it("records a failed run without throwing, so other sources can continue", async () => {
        const result = await runIngest(
            db,
            "github",
            async () => {
                throw new Error("upstream exploded");
            },
            { now: new Date() }
        );
        expect(result).toMatchObject({ status: "failed", error: "upstream exploded" });

        const [run] = await db.select().from(schema.ingestRuns);
        expect(run).toMatchObject({ source: "github", status: "failed", error: "upstream exploded" });
        expect(await db.select().from(schema.items)).toHaveLength(0);
    });

    it("records a failed run when the upsert itself fails, and rolls back partial writes", async () => {
        const bad = item(2, { title: null as unknown as string }); // violates NOT NULL
        const result = await runIngest(db, "hackernews", async () => ({ items: [item(1), bad], skipped: 0 }), {
            now: new Date(),
        });
        expect(result.status).toBe("failed");

        const [run] = await db.select().from(schema.ingestRuns);
        expect(run).toMatchObject({ status: "failed", fetched: 2 });
        expect(await db.select().from(schema.items)).toHaveLength(0);
    });
});

describe("classifyPending", () => {
    const fixed = (id: string, category: "ai" | "security", fail?: (title: string) => boolean): Classifier => ({
        id,
        async classify({ title }) {
            if (fail?.(title)) throw new Error(`cannot classify ${title}`);
            return { category, confidence: 0.9, usage: { inputTokens: 100, outputTokens: 5 } };
        },
    });

    it("classifies only pending items and is a no-op on re-run", async () => {
        await upsertItems(db, [item(1), item(2), item(3)]);

        const first = await classifyPending(db, fixed("test:v1", "ai"));
        expect(first).toMatchObject({ pending: 3, classified: 3, failed: 0, inputTokens: 300, outputTokens: 15 });

        const second = await classifyPending(db, fixed("test:v1", "ai"));
        expect(second).toMatchObject({ pending: 0, classified: 0 });
    });

    it("re-classifies everything when the classifier id changes", async () => {
        await upsertItems(db, [item(1), item(2)]);
        await classifyPending(db, fixed("test:v1", "ai"));

        const result = await classifyPending(db, fixed("test:v2", "security"));
        expect(result.classified).toBe(2);
        const rows = await db.select().from(schema.itemClassifications);
        expect(rows.map(r => [r.category, r.classifier])).toEqual([
            ["security", "test:v2"],
            ["security", "test:v2"],
        ]);
    });

    it("counts failures without stopping the batch, and retries them next run", async () => {
        await upsertItems(db, [item(1), item(2), item(3)]);
        const result = await classifyPending(db, fixed("test:v1", "ai", t => t === "Story 2"));
        expect(result).toMatchObject({ classified: 2, failed: 1, firstError: "cannot classify Story 2" });

        const retry = await classifyPending(db, fixed("test:v1", "ai"));
        expect(retry).toMatchObject({ pending: 1, classified: 1 });
    });

    it("feeds categories into listItems and filters by category with pagination", async () => {
        await upsertItems(db, Array.from({ length: 6 }, (_, i) => item(i + 1)));
        // Odd items are security, even items are ai.
        await classifyPending(db, {
            id: "test:v1",
            async classify({ title }) {
                return { category: Number(title.split(" ")[1]) % 2 ? "security" : "ai", confidence: 1 };
            },
        });

        const all = await listItems(db, { limit: 10 });
        expect(all.items.every(i => i.category !== null)).toBe(true);

        const page1 = await listItems(db, { category: "security", limit: 2 });
        const page2 = await listItems(db, { category: "security", limit: 2, cursor: decodeCursor(page1.nextCursor!) });
        expect([...page1.items, ...page2.items].map(i => i.externalId)).toEqual(["5", "3", "1"]);
        expect(page2.nextCursor).toBeNull();
    });
});

describe("embeddings and similar items (pgvector)", () => {
    const embedder = createHashingEmbedder();
    const titled = (n: number, title: string) => item(n, { title });

    it("embeds pending items once, and re-embeds when the model changes", async () => {
        await upsertItems(db, [titled(1, "Rust web framework"), titled(2, "Postgres vector search")]);
        expect(await embedPending(db, embedder, { batchSize: 1 })).toEqual({ pending: 2, embedded: 2 });
        expect(await embedPending(db, embedder)).toEqual({ pending: 0, embedded: 0 });

        const other = { ...embedder, id: "hashing:v2" };
        expect(await embedPending(db, other)).toEqual({ pending: 2, embedded: 2 });
        const rows = await db.select().from(schema.itemEmbeddings);
        expect(rows.every(r => r.model === "hashing:v2" && r.embedding.length === schema.EMBEDDING_DIMENSIONS)).toBe(true);
    });

    it("returns the nearest items by cosine similarity, excluding the item itself", async () => {
        await upsertItems(db, [
            titled(1, "Postgres vector search with pgvector"),
            titled(2, "pgvector vector search tuning for Postgres"),
            titled(3, "Chocolate cake recipe"),
            titled(4, "Postgres replication guide"),
        ]);
        await embedPending(db, embedder);

        const similar = await similarItems(db, 1, { limit: 3 });
        expect(similar!.map(s => s.externalId)).toEqual(["2", "4", "3"]);
        expect(similar![0]!.similarity).toBeGreaterThan(similar![2]!.similarity);
        expect(similar![0]!.similarity).toBeLessThanOrEqual(1);
    });

    it("returns null for an item without an embedding, and finds items for a free-text vector", async () => {
        await upsertItems(db, [titled(1, "Rust compiler release"), titled(2, "Kubernetes autoscaling")]);
        expect(await similarItems(db, 1)).toBeNull();

        await embedPending(db, embedder);
        const [query] = await embedder.embed(["kubernetes"]);
        const hits = await nearestItems(db, query!, { model: embedder.id, limit: 1 });
        expect(hits.map(h => h.externalId)).toEqual(["2"]);
        expect(await getItem(db, 999)).toBeNull();
    });
});
