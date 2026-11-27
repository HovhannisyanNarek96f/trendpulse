import { desc, eq, isNull, ne, or, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import { itemEmbeddings, items } from "../db/schema";
import { withSpan } from "../telemetry/tracing";
import type { Embedder } from "./types";

export interface EmbedRunResult {
    pending: number;
    embedded: number;
}

/**
 * Embeds items with no vector, or a vector from a different model. Idempotent (upsert on item_id).
 * Batches are sequential: the local model is CPU-bound, so parallel batches don't help.
 */
export async function embedPending(
    db: Db,
    embedder: Embedder,
    { limit = 1000, batchSize = 32 }: { limit?: number; batchSize?: number } = {}
): Promise<EmbedRunResult> {
    const pending = await db
        .select({ id: items.id, title: items.title })
        .from(items)
        .leftJoin(itemEmbeddings, eq(itemEmbeddings.itemId, items.id))
        .where(or(isNull(itemEmbeddings.itemId), ne(itemEmbeddings.model, embedder.id)))
        .orderBy(desc(items.publishedAt), desc(items.id))
        .limit(limit);

    let embedded = 0;
    for (let i = 0; i < pending.length; i += batchSize) {
        const batch = pending.slice(i, i + batchSize);
        const vectors = await withSpan("embeddings.batch", { "gen_ai.request.model": embedder.id, "trendpulse.batch.size": batch.length }, () =>
            embedder.embed(batch.map(item => item.title))
        );
        const values = batch.map((item, j) => ({ itemId: item.id, model: embedder.id, embedding: vectors[j]! }));

        await db
            .insert(itemEmbeddings)
            .values(values)
            .onConflictDoUpdate({
                target: itemEmbeddings.itemId,
                set: { model: sql`excluded.model`, embedding: sql`excluded.embedding`, embeddedAt: sql`now()` },
            });
        embedded += batch.length;
    }
    return { pending: pending.length, embedded };
}
