import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import * as schema from "../src/db/schema";
import { runIngest } from "../src/ingest/run";
import { decodeCursor, encodeCursor, listItems, upsertItems } from "../src/items/repository";
import type { NormalizedItem } from "../src/sources/types";

// Real Postgres (PGlite, in-process WASM) with the real migrations: no Docker needed.
let client: PGlite;
let db: Db;

beforeAll(async () => {
    client = new PGlite();
    db = drizzle(client, { schema }) as unknown as Db;
    await migrate(drizzle(client), { migrationsFolder: "drizzle" });
});

afterAll(async () => {
    await client.close();
});

beforeEach(async () => {
    await client.exec("TRUNCATE items, ingest_runs RESTART IDENTITY");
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
