import { CATEGORIES, type Category } from "../db/schema";
import type { Classifier } from "../classify/types";
import { mapWithConcurrency } from "../lib/concurrency";
import type { GoldenItem } from "./golden";
import { computeMetrics, percentile, type EvalMetrics } from "./metrics";

export interface EvalReport {
    classifier: string;
    items: number;
    errors: number;
    metrics: EvalMetrics<Category>;
    latencyMs: { p50: number; p95: number };
    tokens: { input: number; output: number };
    mistakes: Array<{ id: string; title: string; gold: Category; predicted: Category | "error" }>;
}

/**
 * Runs a classifier over the golden set. A failed call counts as a wrong answer
 * (predicted "other" for the metrics) and is listed separately, so errors can't inflate scores.
 */
export async function runEval(
    classifier: Classifier,
    golden: readonly GoldenItem[],
    { concurrency = 4, now = () => performance.now() }: { concurrency?: number; now?: () => number } = {}
): Promise<EvalReport> {
    const results = await mapWithConcurrency(golden, concurrency, async item => {
        const started = now();
        const result = await classifier.classify({ title: item.title, source: item.source });
        return { result, ms: now() - started };
    });

    const predicted: Category[] = [];
    const latencies: number[] = [];
    const tokens = { input: 0, output: 0 };
    const mistakes: EvalReport["mistakes"] = [];
    let errors = 0;

    results.forEach((r, i) => {
        const item = golden[i]!;
        if (!r.ok) {
            errors++;
            predicted.push(item.label === "other" ? "ai" : "other"); // guaranteed wrong
            mistakes.push({ id: item.id, title: item.title, gold: item.label, predicted: "error" });
            return;
        }
        predicted.push(r.value.result.category);
        latencies.push(r.value.ms);
        tokens.input += r.value.result.usage?.inputTokens ?? 0;
        tokens.output += r.value.result.usage?.outputTokens ?? 0;
        if (r.value.result.category !== item.label) {
            mistakes.push({ id: item.id, title: item.title, gold: item.label, predicted: r.value.result.category });
        }
    });

    return {
        classifier: classifier.id,
        items: golden.length,
        errors,
        metrics: computeMetrics(
            CATEGORIES,
            golden.map(g => g.label),
            predicted
        ),
        latencyMs: { p50: Math.round(percentile(latencies, 50)), p95: Math.round(percentile(latencies, 95)) },
        tokens,
        mistakes,
    };
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

export function formatReport(report: EvalReport, cost?: number): string {
    const m = report.metrics;
    const lines = [
        `## ${report.classifier}`,
        "",
        `Items: ${report.items} · errors: ${report.errors} · accuracy **${pct(m.accuracy)}** · macro precision **${pct(m.macroPrecision)}** · macro recall ${pct(m.macroRecall)} · macro F1 ${pct(m.macroF1)}`,
        `Latency p50 ${report.latencyMs.p50} ms · p95 ${report.latencyMs.p95} ms · tokens in/out ${report.tokens.input}/${report.tokens.output}` +
            (cost !== undefined ? ` · cost $${cost.toFixed(4)}` : ""),
        "",
        "| category | precision | recall | F1 | support | predicted |",
        "|---|---:|---:|---:|---:|---:|",
        ...CATEGORIES.map(c => {
            const x = m.perClass[c];
            return `| ${c} | ${pct(x.precision)} | ${pct(x.recall)} | ${pct(x.f1)} | ${x.support} | ${x.predicted} |`;
        }),
        "",
        "Confusion matrix (rows = gold, columns = predicted):",
        "",
        `| gold \\ pred | ${CATEGORIES.join(" | ")} |`,
        `|---|${CATEGORIES.map(() => "---:").join("|")}|`,
        ...CATEGORIES.map(g => `| ${g} | ${CATEGORIES.map(p => m.confusion[g][p] || "·").join(" | ")} |`),
        "",
        `Mistakes (${report.mistakes.length}):`,
        "",
        ...report.mistakes.map(x => `- \`${x.gold}\` → \`${x.predicted}\`: ${x.title}`),
    ];
    return lines.join("\n");
}
