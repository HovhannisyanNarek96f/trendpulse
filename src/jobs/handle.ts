import { createClassifier } from "../classify";
import { classifyPending } from "../classify/run";
import type { Db } from "../db/client";
import { runIngest, skippedRatio, SKIPPED_RATIO_WARN } from "../ingest/run";
import { fetchers as defaultFetchers } from "../sources";
import type { SourceFetcher } from "../sources/types";
import type { JobMessage } from "./messages";

export interface JobDeps {
    db: Db;
    env: Record<string, string | undefined>;
    fetchers?: Record<string, SourceFetcher>;
    now?: () => Date;
    /** Structured log line (one JSON object per call). */
    log?: (entry: Record<string, unknown>) => void;
}

/** Thrown for failures that should be retried by the queue (and land in the DLQ after maxReceiveCount). */
export class RetryableJobError extends Error {
    override name = "RetryableJobError";
}

/**
 * Runs one job. Returns a summary on success, throws RetryableJobError when the queue should retry.
 * A run skipped because another run holds the lock is a success: retrying would just collide again.
 */
export async function handleJob(message: JobMessage, deps: JobDeps): Promise<Record<string, unknown>> {
    const log = deps.log ?? (entry => console.log(JSON.stringify(entry)));

    switch (message.type) {
        case "ingest": {
            const fetchers = deps.fetchers ?? defaultFetchers;
            const result = await runIngest(deps.db, message.source, fetchers[message.source]!, {
                now: deps.now?.() ?? new Date(),
                env: deps.env,
            });
            const ratio = skippedRatio(result);
            log({ event: "ingest_run", ...result, skippedRatio: ratio, skippedRatioHigh: ratio > SKIPPED_RATIO_WARN });
            if (result.status === "failed") throw new RetryableJobError(`ingest ${message.source} failed: ${result.error}`);
            return { ...result };
        }
        case "classify": {
            const classifier = createClassifier(deps.env);
            const result = await classifyPending(deps.db, classifier, { limit: message.limit });
            log({ event: "classify_run", classifier: classifier.id, ...result });
            // Partial failures are retried by the next scheduled run (they stay pending), not by SQS.
            if (result.failed > 0 && result.classified === 0) {
                throw new RetryableJobError(`classify failed for all ${result.failed} items: ${result.firstError}`);
            }
            return { ...result };
        }
    }
}
