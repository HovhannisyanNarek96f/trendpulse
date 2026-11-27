import { and, desc, eq, getTableColumns, gte, sql, type SQL } from "drizzle-orm";

import type { Db } from "../db/client";
import { itemClassifications, items, type Category, type Source } from "../db/schema";
import type { FeedItem } from "./repository";

export interface SearchFilters {
    source?: Source;
    category?: Category;
    /** Only items published in the last N days. */
    sinceDays?: number;
    limit: number;
    now?: Date;
}

/** Must match the expression of items_title_fts_idx exactly, or Postgres can't use the index. */
const titleVector = sql`to_tsvector('english', ${items.title})`;

function filterConditions(filters: SearchFilters): SQL[] {
    const conditions: SQL[] = [];
    if (filters.source) conditions.push(eq(items.source, filters.source));
    if (filters.category) conditions.push(eq(itemClassifications.category, filters.category));
    if (filters.sinceDays) {
        const now = filters.now ?? new Date();
        conditions.push(gte(items.publishedAt, new Date(now.getTime() - filters.sinceDays * 86_400_000)));
    }
    return conditions;
}

/**
 * Keyword search with Postgres full-text search. websearch_to_tsquery accepts user syntax
 * ("rust -game", "postgres OR mysql", quoted phrases) and never throws on odd input.
 * Ranked by ts_rank, then recency.
 */
export async function searchItems(db: Db, query: string, filters: SearchFilters): Promise<Array<FeedItem & { rank: number }>> {
    const tsquery = sql`websearch_to_tsquery('english', ${query})`;
    const rank = sql<number>`ts_rank(${titleVector}, ${tsquery})`.mapWith(Number);

    return db
        .select({ ...getTableColumns(items), category: itemClassifications.category, rank })
        .from(items)
        .leftJoin(itemClassifications, eq(itemClassifications.itemId, items.id))
        .where(and(sql`${titleVector} @@ ${tsquery}`, ...filterConditions(filters)))
        .orderBy(desc(rank), desc(items.publishedAt))
        .limit(filters.limit);
}
