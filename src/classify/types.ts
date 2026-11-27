import type { Category, Source } from "../db/schema";

export interface ClassifyInput {
    title: string;
    source: Source;
}

export interface Classification {
    category: Category;
    /** Self-reported by the model (0–1). Useful for triage, not a calibrated probability. */
    confidence: number;
    usage?: { inputTokens: number; outputTokens: number };
}

export interface Classifier {
    /** Stable id stored with each result, e.g. "openai:gpt-4.1-mini:v1". Changing it re-classifies items. */
    readonly id: string;
    classify(input: ClassifyInput): Promise<Classification>;
}
