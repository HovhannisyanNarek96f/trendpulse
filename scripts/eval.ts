import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";

import { createClassifier } from "../src/classify";
import { loadGoldenSet } from "../src/evals/golden";
import { formatReport, runEval } from "../src/evals/run";

// Usage:
//   npm run eval -- --classifier heuristic --min-macro-precision 0.6
//   npm run eval -- --classifier openai --model gpt-4.1-mini --model gpt-5-mini --report evals/reports/openai.md
// Optional cost: OPENAI_PRICE_IN_PER_MTOK / OPENAI_PRICE_OUT_PER_MTOK (USD per 1M tokens).
async function main() {
    const { values } = parseArgs({
        options: {
            classifier: { type: "string", default: process.env.CLASSIFIER },
            model: { type: "string", multiple: true },
            golden: { type: "string", default: "evals/golden.jsonl" },
            "min-macro-precision": { type: "string" },
            concurrency: { type: "string", default: "4" },
            report: { type: "string" },
        },
    });

    const golden = loadGoldenSet(values.golden!);
    const models = values.model?.length ? values.model : [undefined];
    const minPrecision = values["min-macro-precision"] ? Number(values["min-macro-precision"]) : undefined;
    const priceIn = Number(process.env.OPENAI_PRICE_IN_PER_MTOK) || undefined;
    const priceOut = Number(process.env.OPENAI_PRICE_OUT_PER_MTOK) || undefined;

    const sections: string[] = [];
    const summary: string[] = ["| classifier | accuracy | macro P | macro R | macro F1 | errors | p50 ms | p95 ms | tokens in/out |", "|---|---:|---:|---:|---:|---:|---:|---:|---:|"];
    let failedGate = false;

    for (const model of models) {
        const env = { ...process.env, ...(model ? { OPENAI_MODEL: model } : {}) };
        const classifier = createClassifier(env, values.classifier);
        console.error(`[eval] ${classifier.id} on ${golden.length} items…`);

        const report = await runEval(classifier, golden, { concurrency: Number(values.concurrency) });
        const cost =
            priceIn && priceOut ? (report.tokens.input * priceIn + report.tokens.output * priceOut) / 1_000_000 : undefined;
        sections.push(formatReport(report, cost));

        const m = report.metrics;
        const p = (n: number) => `${(n * 100).toFixed(1)}%`;
        summary.push(
            `| ${report.classifier} | ${p(m.accuracy)} | ${p(m.macroPrecision)} | ${p(m.macroRecall)} | ${p(m.macroF1)} | ${report.errors} | ${report.latencyMs.p50} | ${report.latencyMs.p95} | ${report.tokens.input}/${report.tokens.output} |`
        );

        if (minPrecision !== undefined && m.macroPrecision < minPrecision) {
            failedGate = true;
            console.error(`[eval] GATE FAILED: ${report.classifier} macro precision ${p(m.macroPrecision)} < ${p(minPrecision)}`);
        }
    }

    const output = [`# Eval report (${golden.length} items, ${new Date().toISOString().slice(0, 10)})`, "", ...summary, "", ...sections].join("\n");
    console.log(output);
    if (values.report) {
        mkdirSync(dirname(values.report), { recursive: true });
        writeFileSync(values.report, `${output}\n`);
    }
    process.exitCode = failedGate ? 1 : 0;
}

main().catch(error => {
    console.error("[eval] fatal:", error);
    process.exit(1);
});
