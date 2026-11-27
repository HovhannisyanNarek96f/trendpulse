import { EMBEDDING_DIMENSIONS } from "../db/schema";
import type { Embedder } from "./types";

export const DEFAULT_LOCAL_MODEL = "Xenova/all-MiniLM-L6-v2";

type Extractor = (texts: string[], options: { pooling: "mean"; normalize: boolean }) => Promise<{ tolist(): unknown }>;

/**
 * Sentence embeddings computed locally with ONNX Runtime: no API key and no per-call cost.
 * all-MiniLM-L6-v2 (384 dims, ~23 MB quantized) is downloaded from the Hugging Face Hub on first
 * use and cached (TRANSFORMERS_CACHE_DIR, or the library default inside node_modules).
 * Loaded lazily via dynamic import, so the web app never bundles the runtime.
 */
export function createLocalEmbedder({
    model = DEFAULT_LOCAL_MODEL,
    cacheDir = process.env.TRANSFORMERS_CACHE_DIR,
}: { model?: string; cacheDir?: string } = {}): Embedder {
    let extractor: Promise<Extractor> | undefined;

    return {
        id: `local:${model}`,
        dimensions: EMBEDDING_DIMENSIONS,
        async embed(texts) {
            if (texts.length === 0) return [];
            extractor ??= import("@huggingface/transformers").then(async ({ pipeline, env }) => {
                if (cacheDir) env.cacheDir = cacheDir;
                return (await pipeline("feature-extraction", model, { dtype: "q8" })) as unknown as Extractor;
            });
            const output = await (await extractor)(texts, { pooling: "mean", normalize: true });
            const vectors = output.tolist() as number[][];
            if (vectors[0]?.length !== EMBEDDING_DIMENSIONS) {
                throw new Error(`${model} returned ${vectors[0]?.length} dims, expected ${EMBEDDING_DIMENSIONS}`);
            }
            return vectors;
        },
    };
}
