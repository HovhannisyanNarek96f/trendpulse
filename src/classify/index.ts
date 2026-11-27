import { createHeuristicClassifier } from "./heuristic";
import { createOpenAIClassifier } from "./openai";
import type { Classifier } from "./types";

/**
 * CLASSIFIER=openai|heuristic (default: openai when OPENAI_API_KEY is set, otherwise heuristic).
 * OPENAI_MODEL overrides the default model.
 */
export function createClassifier(env: Record<string, string | undefined>, name = env.CLASSIFIER): Classifier {
    const kind = name ?? (env.OPENAI_API_KEY ? "openai" : "heuristic");
    if (kind === "heuristic") return createHeuristicClassifier();
    if (kind === "openai") {
        if (!env.OPENAI_API_KEY) throw new Error("CLASSIFIER=openai needs OPENAI_API_KEY (see .env.example)");
        return createOpenAIClassifier({
            apiKey: env.OPENAI_API_KEY,
            model: env.OPENAI_MODEL || undefined,
            baseUrl: env.OPENAI_BASE_URL || undefined,
        });
    }
    throw new Error(`Unknown classifier "${kind}". Use openai or heuristic.`);
}

export type { Classification, Classifier, ClassifyInput } from "./types";
