import { and, cosineDistance, eq, getTableColumns, ne, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import { itemClassifications, itemEmbeddings, items } from "../db/schema";
import type { FeedItem } from "./repository";

export type SimilarItem = FeedItem & { similarity: number };

/** One item with its category, or null. */
export async function getItem(db: Db, id: number): Promise<FeedItem | null> {
    const [row] = await db
        .select({ ...getTableColumns(items), category: itemClassifications.category })
        .from(items)
        .leftJoin(itemClassifications, eq(itemClassifications.itemId, items.id))
        .where(eq(items.id, id));
    return row ?? null;
}

/**
 * Nearest neighbours by cosine distance to a query vector.
 * ORDER BY distance-to-a-constant LIMIT k is the shape the HNSW index can serve.
 */
export async function nearestItems(
    db: Db,
    vector: number[],
    { model, limit = 5, excludeId }: { model: string; limit?: number; excludeId?: number }
): Promise<SimilarItem[]> {
    const distance = cosineDistance(itemEmbeddings.embedding, vector);
    return db
        .select({
            ...getTableColumns(items),
            category: itemClassifications.category,
            similarity: sql<number>`1 - (${distance})`.mapWith(Number),
        })
        .from(itemEmbeddings)
        .innerJoin(items, eq(items.id, itemEmbeddings.itemId))
        .leftJoin(itemClassifications, eq(itemClassifications.itemId, items.id))
        .where(and(eq(itemEmbeddings.model, model), excludeId === undefined ? undefined : ne(items.id, excludeId)))
        .orderBy(distance)
        .limit(limit);
}

/**
 * Items most similar to an existing item. Two queries on purpose: fetching the target vector first
 * lets the second query order by distance to a constant, which uses the HNSW index
 * (a correlated subquery would force a full scan). Returns null if the item has no embedding yet.
 */
export async function similarItems(db: Db, itemId: number, { limit = 5 }: { limit?: number } = {}): Promise<SimilarItem[] | null> {
    const [target] = await db
        .select({ embedding: itemEmbeddings.embedding, model: itemEmbeddings.model })
        .from(itemEmbeddings)
        .where(eq(itemEmbeddings.itemId, itemId));
    if (!target) return null;
    return nearestItems(db, target.embedding, { model: target.model, limit, excludeId: itemId });
}
