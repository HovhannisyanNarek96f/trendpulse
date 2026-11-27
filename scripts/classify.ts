import { createClassifier } from "../src/classify";
import { classifyPending } from "../src/classify/run";
import { connect } from "../src/db/client";
import { startTelemetry } from "../src/telemetry/node";

// Usage: npm run classify [-- --limit 500]
// CLASSIFIER=openai|heuristic, OPENAI_MODEL=... (see .env.example)
const shutdownTelemetry = startTelemetry("trendpulse-classify");

async function main() {
    const limitArg = process.argv.indexOf("--limit");
    const limit = limitArg > -1 ? Number(process.argv[limitArg + 1]) : 200;

    const classifier = createClassifier(process.env);
    const { db, close } = connect();
    try {
        const started = Date.now();
        const r = await classifyPending(db, classifier, { limit });
        console.log(
            `[classify] ${classifier.id}: pending=${r.pending} classified=${r.classified} failed=${r.failed} tokens=${r.inputTokens}/${r.outputTokens} (${Date.now() - started}ms)`
        );
        if (r.firstError) console.error(`[classify] first error: ${r.firstError}`);
        process.exitCode = r.failed > 0 && r.classified === 0 ? 1 : 0;
    } finally {
        await close();
    }
}

main()
    .catch(error => {
        console.error("[classify] fatal:", error);
        process.exitCode = 1;
    })
    // Flush spans before the process exits.
    .finally(() => shutdownTelemetry());
