// Smoke-tests the *bundled* worker (the exact artifact Lambda runs) against a real Postgres.
// Usage (from infra/): npm run synth && DATABASE_URL=postgres://... node scripts/smoke-bundle.mjs
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const out = "cdk.out";
const asset = readdirSync(out)
    .filter(d => d.startsWith("asset.") && statSync(join(out, d)).isDirectory())
    .map(d => join(out, d, "index.mjs"))
    .find(f => {
        try {
            return statSync(f).isFile();
        } catch {
            return false;
        }
    });
if (!asset) throw new Error("No bundled worker in cdk.out; run npm run synth first");

const { handler } = await import(pathToFileURL(asset).href);
const record = (messageId, body) => ({ messageId, body: JSON.stringify(body), attributes: { ApproximateReceiveCount: "1" } });
const response = await handler({
    Records: [
        record("ingest-hn", { type: "ingest", source: "hackernews" }),
        record("classify", { type: "classify", limit: 50 }),
        record("bad", { type: "nope" }),
    ],
});
console.log("[smoke] response:", JSON.stringify(response));
const failed = response.batchItemFailures.map(f => f.itemIdentifier);
if (failed.length !== 1 || failed[0] !== "bad") {
    console.error("[smoke] expected only the malformed message to fail");
    process.exit(1);
}
console.log("[smoke] ok");
process.exit(0);
