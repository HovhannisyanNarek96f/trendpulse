import { count, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import type { Db } from "../src/db/client";
import { ensureDatabase } from "../src/db/ensure";
import * as schema from "../src/db/schema";
import { runIngest } from "../src/ingest/run";
import { upsertItems } from "../src/items/repository";
import type { NormalizedItem, SourceFetcher } from "../src/sources/types";

/**
 * Failure-drill scenarios (docs/FAILURE_DRILLS.md). They run against a separate database,
 * trendpulse_drills, so your dev data is never touched.
 *
 *   npm run drills -- setup
 *   npm run drills -- duplicate-batch
 *   npm run drills -- failing-upsert
 *   npm run drills -- concurrent-ingest
 *   npm run drills -- seed-bulk 50000
 */
export const DRILL_DATABASE_URL =
    process.env.DRILL_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/trendpulse_drills";

const story = (n: number, overrides: Partial<NormalizedItem> = {}): NormalizedItem => ({
    source: "hackernews",
    externalId: `scenario-${n}`,
    title: `Scenario story ${n}`,
    url: `https://example.com/scenario/${n}`,
    author: "drill",
    score: n,
    publishedAt: new Date(),
    ...overrides,
});

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function lastRun(db: Db) {
    const [run] = await db.select().from(schema.ingestRuns).orderBy(desc(schema.ingestRuns.id)).limit(1);
    return run;
}

async function itemCount(db: Db) {
    const [row] = await db.select({ n: count() }).from(schema.items);
    return row?.n ?? 0;
}

const scenarios: Record<string, (db: Db, sql: postgres.Sql, args: string[]) => Promise<void>> = {
    async setup(_db, sql) {
        await sql`truncate items, ingest_runs, item_classifications, item_embeddings restart identity cascade`;
        console.log("drills database is migrated and empty.");
        console.log(`Use it for npm commands with:\n  export DATABASE_URL=${DRILL_DATABASE_URL}`);
    },

    /** Drill 1: two rows with the same natural key in ONE upsert statement. */
    async "duplicate-batch"(db) {
        const batch = [story(1), story(1, { score: 999, title: "Scenario story 1 (newer copy)" })];
        console.log(`upserting ${batch.length} rows that share the key (hackernews, scenario-1)…`);
        try {
            const written = await upsertItems(db, batch);
            const [row] = await db.select().from(schema.items).where(eq(schema.items.externalId, "scenario-1"));
            console.log(`OK: ${written} row written; stored score=${row?.score}, title="${row?.title}"`);
        } catch (error) {
            console.log(`FAILED: ${errorText(error)}`);
        }
    },

    /** Drill 2: the upsert itself fails mid-run (NOT NULL violation). */
    async "failing-upsert"(db) {
        const before = await itemCount(db);
        const fetcher: SourceFetcher = async () => ({
            items: [story(2), story(3, { title: null as unknown as string })],
            skipped: 0,
        });
        try {
            const result = await runIngest(db, "hackernews", fetcher, { now: new Date() });
            console.log("runIngest returned:", result);
        } catch (error) {
            console.log(`runIngest THREW: ${errorText(error)}`);
        }
        console.log("latest ingest_runs row:", await lastRun(db));
        console.log(`items before=${before} after=${await itemCount(db)}`);
    },

    /** Drill 3: two runs of the same source at the same time (cron + manual run, or SQS redelivery). */
    async "concurrent-ingest"(db) {
        const started = Date.now();
        const slowFetcher =
            (label: string): SourceFetcher =>
            async () => {
                console.log(`  [${label}] fetching (takes 3 s)…`);
                await new Promise(resolve => setTimeout(resolve, 3000));
                return { items: [story(10), story(11)], skipped: 0 };
            };
        const results = await Promise.all(
            ["run A", "run B"].map(async label => {
                const r = await runIngest(db, "hackernews", slowFetcher(label), { now: new Date() });
                return `${label}: status=${r.status} runId=${r.runId} after ${Date.now() - started} ms`;
            })
        );
        results.forEach(line => console.log(line));
        console.log("last 3 ingest_runs:", await db.select().from(schema.ingestRuns).orderBy(desc(schema.ingestRuns.id)).limit(3));
    },

    /** Drill 8: enough rows for the planner to prefer indexes. */
    async "seed-bulk"(_db, sql, args) {
        const rows = Number(args[0] ?? 50_000);
        if (!Number.isInteger(rows) || rows < 1 || rows > 2_000_000) throw new Error("rows must be 1..2,000,000");
        const started = Date.now();
        await sql`
            insert into items (source, external_id, title, url, author, score, published_at)
            select (case when g % 2 = 0 then 'hackernews' else 'github' end)::source,
                   'bulk-' || g,
                   'Bulk item ' || g || case when g % 50 = 0 then ' about postgres indexes' else '' end,
                   'https://example.com/bulk/' || g,
                   'bulk',
                   g % 500,
                   now() - make_interval(mins => g)
            from generate_series(1, ${rows}) as g
            on conflict do nothing`;
        await sql`analyze items`;
        const [row] = await sql`select count(*)::int as n from items`;
        console.log(`items now: ${row?.n} (inserted in ${Date.now() - started} ms, ANALYZE done)`);
    },
};

async function main() {
    const [name, ...args] = process.argv.slice(2);
    const scenario = name ? scenarios[name] : undefined;
    if (!scenario) {
        console.error(`Usage: npm run drills -- <${Object.keys(scenarios).join("|")}> [args]`);
        process.exit(2);
    }

    await ensureDatabase(DRILL_DATABASE_URL);
    const sql = postgres(DRILL_DATABASE_URL, { max: 5, onnotice: () => {} });
    try {
        await scenario(drizzle(sql, { schema }) as unknown as Db, sql, args);
    } finally {
        await sql.end();
    }
}

main().catch(error => {
    console.error("[drills] fatal:", error);
    process.exit(1);
});
