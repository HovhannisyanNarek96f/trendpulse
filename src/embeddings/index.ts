import { createHashingEmbedder } from "./hashing";
import { createLocalEmbedder } from "./local";
import type { Embedder } from "./types";

/** EMBEDDER=local|hashing (default local). */
export function createEmbedder(env: Record<string, string | undefined>): Embedder {
    const kind = env.EMBEDDER || "local";
    if (kind === "local") return createLocalEmbedder({ model: env.EMBEDDING_MODEL || undefined });
    if (kind === "hashing") return createHashingEmbedder();
    throw new Error(`Unknown embedder "${kind}". Use local or hashing.`);
}

export type { Embedder } from "./types";
