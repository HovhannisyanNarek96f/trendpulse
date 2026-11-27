import { and, desc, eq, getTableColumns, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../db/client";
import { CATEGORIES, itemClassifications, items, SOURCES, type Category, type Item, type Source } from "../db/schema";
import type { NormalizedItem } from "../sources/types";

const UPSERT_CHUNK = 500;

/**
 * Idempotent write: INSERT … ON CONFLICT (source, external_id) DO UPDATE.
 * Re-running ingestion refreshes title/score/url and last_seen_at but keeps first_seen_at.
 * Returns the number of rows inserted or updated.
 */
export async function upsertItems(db: Db, rows: NormalizedItem[]): Promise<number> {
    // De-duplicate within the batch: Postgres rejects ON CONFLICT DO UPDATE touching the same row twice.
    const unique = [...new Map(rows.map(r => [`${r.source}:${r.externalId}`, r])).values()];
    let written = 0;

    for (let i = 0; i < unique.length; i += UPSERT_CHUNK) {
        const chunk = unique.slice(i, i + UPSERT_CHUNK);
        const result = await db
            .insert(items)
            .values(chunk)
            .onConflictDoUpdate({
                target: [items.source, items.externalId],
                set: {
                    title: sql`excluded.title`,
                    url: sql`excluded.url`,
                    author: sql`excluded.author`,
                    score: sql`excluded.score`,
                    lastSeenAt: sql`now()`,
                },
            })
            .returning({ id: items.id });
        written += result.length;
    }
    return written;
}

// Keyset (cursor) pagination: stable under inserts and O(log n) per page, unlike OFFSET.
export interface Cursor {
    publishedAt: string; // ISO timestamp
    id: number;
}

const cursorSchema = z.object({ publishedAt: z.iso.datetime(), id: z.number().int().positive() });

export function encodeCursor(item: Pick<Item, "publishedAt" | "id">): string {
    const cursor: Cursor = { publishedAt: item.publishedAt.toISOString(), id: item.id };
    return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

export function decodeCursor(value: string): Cursor | null {
    try {
        const parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

export const listQuerySchema = z.object({
    source: z.enum(SOURCES).optional(),
    category: z.enum(CATEGORIES).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

/** An item as shown in the feed: the row plus its current category (null until classified). */
export type FeedItem = Item & { category: Category | null };

export interface ItemPage {
    items: FeedItem[];
    nextCursor: string | null;
}

export async function listItems(
    db: Db,
    query: { source?: Source; category?: Category; cursor?: Cursor | null; limit: number }
): Promise<ItemPage> {
    const conditions: SQL[] = [];
    if (query.source) conditions.push(eq(items.source, query.source));
    if (query.category) conditions.push(eq(itemClassifications.category, query.category));
    if (query.cursor) {
        // Row-value comparison matches the (published_at DESC, id DESC) index order exactly.
        conditions.push(
            sql`(${items.publishedAt}, ${items.id}) < (${query.cursor.publishedAt}::timestamptz, ${query.cursor.id})`
        );
    }

    const rows = await db
        .select({ ...getTableColumns(items), category: itemClassifications.category })
        .from(items)
        .leftJoin(itemClassifications, eq(itemClassifications.itemId, items.id))
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(items.publishedAt), desc(items.id))
        .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const last = page.at(-1);

    return { items: page, nextCursor: hasMore && last ? encodeCursor(last) : null };
}
