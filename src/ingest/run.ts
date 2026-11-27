import { eq, sql } from "drizzle-orm";

import { rowsOf, type Db } from "../db/client";
import { ingestRuns, SOURCES, type Source } from "../db/schema";
import { upsertItems } from "../items/repository";
import type { FetchContext, SourceFetcher } from "../sources/types";
import { withSpan } from "../telemetry/tracing";

/** First key of the two-key advisory lock; identifies "ingest" locks among any other advisory locks. */
export const INGEST_LOCK_NAMESPACE = 7001;

/** Warn when more than this share of upstream records fail validation: the API probably changed. */
export const SKIPPED_RATIO_WARN = 0.2;

export interface RunResult {
    /** null when the run was skipped because another run of the same source holds the lock. */
    runId: number | null;
    source: Source;
    status: "succeeded" | "failed" | "locked";
    fetched: number;
    upserted: number;
    skipped: number;
    error?: string;
}

export function skippedRatio(result: Pick<RunResult, "fetched" | "skipped">): number {
    const total = result.fetched + result.skipped;
    return total === 0 ? 0 : result.skipped / total;
}

/**
 * Runs one source end to end and records the outcome in ingest_runs.
 *
 * - **No overlap:** a transaction-scoped advisory lock per source. A second concurrent run of the
 *   same source (cron + manual run, or two SQS deliveries) returns `locked` and does nothing.
 *   The lock is released automatically on commit, rollback or a dropped connection.
 * - **Atomic:** the run row and the upserted items commit together, so a crash leaves no
 *   half-written run. The work runs in a savepoint so a failed upsert can still record a failed run.
 * - **Never throws for source failures:** one broken source must not stop the others.
 */
export async function runIngest(db: Db, source: Source, fetcher: SourceFetcher, ctx: FetchContext): Promise<RunResult> {
    return withSpan("ingest.run", { "trendpulse.source": source }, async span => {
        const result = await runIngestTx(db, source, fetcher, ctx);
        span.setAttributes({
            "trendpulse.run.status": result.status,
            "trendpulse.run.fetched": result.fetched,
            "trendpulse.run.upserted": result.upserted,
            "trendpulse.run.skipped": result.skipped,
        });
        return result;
    });
}

async function runIngestTx(db: Db, source: Source, fetcher: SourceFetcher, ctx: FetchContext): Promise<RunResult> {
    return db.transaction(async tx => {
        const [lock] = rowsOf<{ locked: boolean }>(
            await tx.execute(
                sql`select pg_try_advisory_xact_lock(${INGEST_LOCK_NAMESPACE}, ${SOURCES.indexOf(source)}) as locked`
            )
        );
        if (!lock?.locked) {
            return { runId: null, source, status: "locked", fetched: 0, upserted: 0, skipped: 0 } satisfies RunResult;
        }

        const [run] = await tx.insert(ingestRuns).values({ source }).returning({ id: ingestRuns.id });
        if (!run) throw new Error("Failed to create ingest run row");

        let fetched = 0;
        let skipped = 0;
        try {
            const upserted = await tx.transaction(async savepoint => {
                const result = await fetcher(ctx);
                fetched = result.items.length;
                skipped = result.skipped;
                return upsertItems(savepoint, result.items);
            });

            await tx
                .update(ingestRuns)
                .set({ status: "succeeded", finishedAt: new Date(), fetched, upserted, skipped })
                .where(eq(ingestRuns.id, run.id));

            return { runId: run.id, source, status: "succeeded", fetched, upserted, skipped } satisfies RunResult;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            await tx
                .update(ingestRuns)
                .set({ status: "failed", finishedAt: new Date(), fetched, skipped, error: message.slice(0, 2000) })
                .where(eq(ingestRuns.id, run.id));

            return { runId: run.id, source, status: "failed", fetched, upserted: 0, skipped, error: message } satisfies RunResult;
        }
    });
}
