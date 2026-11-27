export interface ClassMetrics {
    precision: number;
    recall: number;
    f1: number;
    /** Gold items with this label. */
    support: number;
    /** Items predicted as this label. */
    predicted: number;
}

export interface EvalMetrics<L extends string> {
    accuracy: number;
    /** Averages over labels that appear in the gold set (support > 0). */
    macroPrecision: number;
    macroRecall: number;
    macroF1: number;
    perClass: Record<L, ClassMetrics>;
    /** confusion[gold][predicted] = count */
    confusion: Record<L, Record<L, number>>;
}

const ratio = (a: number, b: number) => (b === 0 ? 0 : a / b);

/**
 * Multi-class metrics. Precision is 0 for a label that is never predicted (zero_division=0),
 * so a classifier can't game macro precision by never predicting hard labels.
 */
export function computeMetrics<L extends string>(labels: readonly L[], gold: readonly L[], predicted: readonly L[]): EvalMetrics<L> {
    if (gold.length !== predicted.length) throw new Error("gold and predicted must have the same length");

    const confusion = Object.fromEntries(
        labels.map(g => [g, Object.fromEntries(labels.map(p => [p, 0]))])
    ) as Record<L, Record<L, number>>;
    gold.forEach((g, i) => confusion[g][predicted[i]!]++);

    const perClass = {} as Record<L, ClassMetrics>;
    for (const label of labels) {
        const tp = confusion[label][label];
        const support = labels.reduce((n, p) => n + confusion[label][p], 0);
        const predictedCount = labels.reduce((n, g) => n + confusion[g][label], 0);
        const precision = ratio(tp, predictedCount);
        const recall = ratio(tp, support);
        perClass[label] = {
            precision,
            recall,
            f1: ratio(2 * precision * recall, precision + recall),
            support,
            predicted: predictedCount,
        };
    }

    const present = labels.filter(l => perClass[l].support > 0);
    const mean = (pick: (m: ClassMetrics) => number) => ratio(present.reduce((s, l) => s + pick(perClass[l]), 0), present.length);
    const correct = gold.filter((g, i) => g === predicted[i]).length;

    return {
        accuracy: ratio(correct, gold.length),
        macroPrecision: mean(m => m.precision),
        macroRecall: mean(m => m.recall),
        macroF1: mean(m => m.f1),
        perClass,
        confusion,
    };
}

export function percentile(values: readonly number[], p: number): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[index]!;
}
