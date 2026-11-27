import { EMBEDDING_DIMENSIONS } from "../db/schema";
import type { Embedder } from "./types";

/**
 * Deterministic bag-of-words "embedding" (feature hashing). Texts that share words get similar
 * vectors, which is enough to test the storage and nearest-neighbour SQL without downloading a model.
 * Not semantic: use createLocalEmbedder for real data.
 */
export function createHashingEmbedder(dimensions = EMBEDDING_DIMENSIONS): Embedder {
    return {
        id: "hashing:v1",
        dimensions,
        async embed(texts) {
            return texts.map(text => {
                const vector = new Array<number>(dimensions).fill(0);
                for (const token of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
                    const h = fnv1a(token);
                    vector[h % dimensions]! += h & 0x80000000 ? -1 : 1;
                }
                const norm = Math.hypot(...vector) || 1;
                return vector.map(x => x / norm);
            });
        },
    };
}

function fnv1a(text: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash;
}
