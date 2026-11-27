import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";

import type { Db } from "../src/db/client";
import * as schema from "../src/db/schema";
import { INGEST_LOCK_NAMESPACE, runIngest } from "../src/ingest/run";

// Needs two real sessions, which PGlite (single connection) can't provide.
// CI sets TEST_DATABASE_URL to the Postgres service after migrations; locally:
//   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/trendpulse npm test
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("runIngest on real Postgres", () => {
    const holder = postgres(url!, { max: 1 });
    const worker = postgres(url!, { max: 1 });
    const db = drizzle(worker, { schema }) as unknown as Db;

    afterAll(async () => {
        await Promise.all([holder.end(), worker.end()]);
    });

    it("skips a run while another session holds the lock for that source", async () => {
        let release!: () => void;
        const released = new Promise<void>(resolve => (release = resolve));
        let lockTaken!: () => void;
        const taken = new Promise<void>(resolve => (lockTaken = resolve));

        const holding = holder.begin(async tx => {
            await tx`select pg_advisory_xact_lock(${INGEST_LOCK_NAMESPACE}, ${schema.SOURCES.indexOf("github")})`;
            lockTaken();
            await released;
        });
        await taken;

        let called = false;
        const fetcher = async () => {
            called = true;
            return { items: [], skipped: 0 };
        };

        const locked = await runIngest(db, "github", fetcher, { now: new Date() });
        expect(locked).toMatchObject({ status: "locked", runId: null });
        expect(called).toBe(false);

        // Other sources are not blocked.
        const other = await runIngest(db, "hackernews", fetcher, { now: new Date() });
        expect(other.status).toBe("succeeded");

        release();
        await holding;

        const after = await runIngest(db, "github", fetcher, { now: new Date() });
        expect(after.status).toBe("succeeded");
    });
});
