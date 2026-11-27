import { connect } from "../src/db/client";
import { startTelemetry } from "../src/telemetry/node";
import { createEmbedder } from "../src/embeddings";
import { embedPending } from "../src/embeddings/run";

// Usage: npm run embed [-- --limit 2000]
// EMBEDDER=local (default; downloads all-MiniLM-L6-v2 once) or hashing (no download, not semantic).
const shutdownTelemetry = startTelemetry("trendpulse-embed");

async function main() {
    const limitArg = process.argv.indexOf("--limit");
    const limit = limitArg > -1 ? Number(process.argv[limitArg + 1]) : 1000;

    const embedder = createEmbedder(process.env);
    const { db, close } = connect();
    try {
        const started = Date.now();
        const r = await embedPending(db, embedder, { limit });
        console.log(`[embed] ${embedder.id}: pending=${r.pending} embedded=${r.embedded} (${Date.now() - started}ms)`);
    } finally {
        await close();
    }
}

main()
    .catch(error => {
        console.error("[embed] fatal:", error);
        process.exitCode = 1;
    })
    // Flush spans before the process exits.
    .finally(() => shutdownTelemetry());
