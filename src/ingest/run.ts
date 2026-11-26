import { eq } from "drizzle-orm";

import type { Db } from "../db/client";
import { ingestRuns, type Source } from "../db/schema";
import { upsertItems } from "../items/repository";
import type { FetchContext, SourceFetcher } from "../sources/types";

export interface RunResult {
    runId: number;
    source: Source;
    status: "succeeded" | "failed";
    fetched: number;
    upserted: number;
    error?: string;
}

/**
 * Runs one source end to end and records the outcome in ingest_runs.
 * Never throws for source failures: the caller decides what a failed run means,
 * and one broken source must not stop the others.
 */
export async function runIngest(db: Db, source: Source, fetcher: SourceFetcher, ctx: FetchContext): Promise<RunResult> {
    const [run] = await db.insert(ingestRuns).values({ source }).returning({ id: ingestRuns.id });
    if (!run) throw new Error("Failed to create ingest run row");

    let fetched = 0;
    try {
        const rows = await fetcher(ctx);
        fetched = rows.length;
        const upserted = await upsertItems(db, rows);

        await db
            .update(ingestRuns)
            .set({ status: "succeeded", finishedAt: new Date(), fetched, upserted })
            .where(eq(ingestRuns.id, run.id));

        return { runId: run.id, source, status: "succeeded", fetched, upserted };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await db
            .update(ingestRuns)
            .set({ status: "failed", finishedAt: new Date(), fetched, error: message.slice(0, 2000) })
            .where(eq(ingestRuns.id, run.id));

        return { runId: run.id, source, status: "failed", fetched, upserted: 0, error: message };
    }
}
