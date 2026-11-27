import { connect } from "../src/db/client";
import { startTelemetry } from "../src/telemetry/node";
import { SOURCES, type Source } from "../src/db/schema";
import { runIngest, SKIPPED_RATIO_WARN, skippedRatio } from "../src/ingest/run";
import { fetchers } from "../src/sources";

// Usage: npm run ingest              -> all sources
//        npm run ingest -- github    -> one source
const shutdownTelemetry = startTelemetry("trendpulse-ingest");

async function main() {
    const requested = process.argv.slice(2);
    const unknown = requested.filter(s => !(SOURCES as readonly string[]).includes(s));
    if (unknown.length) {
        console.error(`Unknown source(s): ${unknown.join(", ")}. Valid: ${SOURCES.join(", ")}`);
        process.exit(2);
    }
    const sources = (requested.length ? requested : SOURCES) as Source[];

    const { db, close } = connect();
    let failed = 0;

    try {
        // Sequential on purpose: two small sources, and it keeps upstream rate limits predictable.
        for (const source of sources) {
            const started = Date.now();
            const result = await runIngest(db, source, fetchers[source], { now: new Date(), env: process.env });
            const ms = Date.now() - started;

            if (result.status === "succeeded") {
                console.log(
                    `[ingest] ${source}: fetched=${result.fetched} upserted=${result.upserted} skipped=${result.skipped} (${ms}ms, run #${result.runId})`
                );
                if (skippedRatio(result) > SKIPPED_RATIO_WARN) {
                    console.warn(`[ingest] ${source}: ${Math.round(skippedRatio(result) * 100)}% of records failed validation`);
                }
            } else if (result.status === "locked") {
                console.log(`[ingest] ${source}: another run holds the lock, skipped`);
            } else {
                failed++;
                console.error(`[ingest] ${source}: FAILED after ${ms}ms (run #${result.runId}): ${result.error}`);
            }
        }
    } finally {
        await close();
    }

    process.exitCode = failed ? 1 : 0;
}

main()
    .catch(error => {
        console.error("[ingest] fatal:", error);
        process.exitCode = 1;
    })
    // Flush spans before the process exits.
    .finally(() => shutdownTelemetry());
