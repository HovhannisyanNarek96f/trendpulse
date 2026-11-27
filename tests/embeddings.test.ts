import { describe, expect, it } from "vitest";

import { EMBEDDING_DIMENSIONS } from "../src/db/schema";
import { createHashingEmbedder } from "../src/embeddings/hashing";
import { createLocalEmbedder } from "../src/embeddings/local";

const dot = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i]!, 0);

describe("hashing embedder", () => {
    it("is deterministic, normalized and puts shared words close together", async () => {
        const e = createHashingEmbedder();
        const [a, b, c, again] = await e.embed(["postgres vector search", "vector search in postgres", "chocolate cake", "postgres vector search"]);
        expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
        expect(Math.hypot(...a!)).toBeCloseTo(1);
        expect(again).toEqual(a);
        expect(dot(a!, b!)).toBeGreaterThan(dot(a!, c!));
    });
});

// Downloads ~23 MB on first run. CI runs it with a cached model dir; locally: RUN_MODEL_TESTS=1 npm test
describe.skipIf(!process.env.RUN_MODEL_TESTS)("local embedder (all-MiniLM-L6-v2)", () => {
    it("produces normalized 384-dim vectors with real semantic similarity", async () => {
        const e = createLocalEmbedder();
        const [db1, db2, food] = await e.embed([
            "New PostgreSQL release speeds up autovacuum",
            "Postgres 18 improves vacuum performance",
            "The best chocolate cake recipe",
        ]);
        expect(db1).toHaveLength(384);
        expect(Math.hypot(...db1!)).toBeCloseTo(1, 3);
        // Few shared words, same meaning: only a semantic model gets this right.
        expect(dot(db1!, db2!)).toBeGreaterThan(dot(db1!, food!) + 0.3);
    }, 120_000);
});
