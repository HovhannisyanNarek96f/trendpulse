import { describe, expect, it } from "vitest";

import type { Classifier } from "../src/classify/types";
import { CATEGORIES } from "../src/db/schema";
import { loadGoldenSet } from "../src/evals/golden";
import { computeMetrics, percentile } from "../src/evals/metrics";
import { runEval } from "../src/evals/run";

describe("computeMetrics", () => {
    it("matches a hand-computed example", () => {
        const labels = ["a", "b", "c"] as const;
        const gold = ["a", "a", "a", "b", "b", "c"] as const;
        const pred = ["a", "a", "b", "b", "a", "a"] as const;
        const m = computeMetrics(labels, gold, pred);

        // a: tp=2, predicted=4, support=3 · b: tp=1, predicted=2, support=2 · c: tp=0, predicted=0, support=1
        expect(m.perClass.a).toMatchObject({ precision: 0.5, recall: 2 / 3, support: 3, predicted: 4 });
        expect(m.perClass.b).toMatchObject({ precision: 0.5, recall: 0.5 });
        expect(m.perClass.c).toMatchObject({ precision: 0, recall: 0, f1: 0 });
        expect(m.accuracy).toBeCloseTo(3 / 6);
        expect(m.macroPrecision).toBeCloseTo((0.5 + 0.5 + 0) / 3);
        expect(m.confusion.a).toEqual({ a: 2, b: 1, c: 0 });
        expect(m.confusion.c).toEqual({ a: 1, b: 0, c: 0 });
    });

    it("averages only over labels present in the gold set", () => {
        const m = computeMetrics(["a", "b", "z"] as const, ["a", "b"], ["a", "b"]);
        expect(m.macroPrecision).toBe(1);
    });

    it("computes percentiles", () => {
        expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
        expect(percentile([1, 2, 3, 4, 100], 95)).toBe(100);
        expect(percentile([], 95)).toBe(0);
    });
});

describe("golden set", () => {
    const golden = loadGoldenSet("evals/golden.jsonl");

    it("has 100 unique, valid items covering every category", () => {
        expect(golden).toHaveLength(100);
        expect(new Set(golden.map(g => g.id)).size).toBe(100);
        expect(new Set(golden.map(g => g.label))).toEqual(new Set(CATEGORIES));
    });
});

describe("runEval", () => {
    it("scores a perfect classifier at 100% and counts errors as wrong answers", async () => {
        const golden = loadGoldenSet("evals/golden.jsonl").slice(0, 20);
        const byTitle = new Map(golden.map(g => [g.title, g.label]));
        let calls = 0;
        const flaky: Classifier = {
            id: "test:flaky",
            async classify({ title }) {
                if (++calls === 1) throw new Error("timeout");
                return { category: byTitle.get(title)!, confidence: 1, usage: { inputTokens: 10, outputTokens: 2 } };
            },
        };

        const report = await runEval(flaky, golden, { concurrency: 1 });
        expect(report.errors).toBe(1);
        expect(report.metrics.accuracy).toBeCloseTo(19 / 20);
        expect(report.mistakes).toEqual([expect.objectContaining({ predicted: "error" })]);
        expect(report.tokens).toEqual({ input: 190, output: 38 });
    });
});
