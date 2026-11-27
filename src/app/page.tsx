import Link from "next/link";

import { getDb } from "../db/client";
import { CATEGORIES, type Category, type Source } from "../db/schema";
import { decodeCursor, listItems, listQuerySchema, type ItemPage } from "../items/repository";
import { SOURCE_LABELS } from "./format";
import { ItemMeta } from "./ItemMeta";

export const dynamic = "force-dynamic";

type Filters = { source?: Source; category?: Category; cursor?: string };

function feedHref(filters: Filters): string {
    const params = new URLSearchParams();
    if (filters.source) params.set("source", filters.source);
    if (filters.category) params.set("category", filters.category);
    if (filters.cursor) params.set("cursor", filters.cursor);
    const qs = params.toString();
    return qs ? `/?${qs}` : "/";
}

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
    const params = await searchParams;
    const query = listQuerySchema.safeParse(params);
    const { source, category, cursor, limit } = query.success
        ? query.data
        : { source: undefined, category: undefined, cursor: undefined, limit: 30 };

    let page: ItemPage | null = null;
    let error: string | null = null;
    try {
        page = await listItems(getDb(), { source, category, cursor: cursor ? decodeCursor(cursor) : null, limit });
    } catch (e) {
        error = e instanceof Error ? e.message : "Unknown error";
    }

    return (
        <main>
            <h1>TrendPulse</h1>
            <p className="subtitle">Fast-rising stories and repositories, newest first.</p>

            <nav className="filters" aria-label="Filter by source">
                <Link href={feedHref({ category })} aria-current={!source ? "page" : undefined}>
                    All sources
                </Link>
                {(Object.keys(SOURCE_LABELS) as Source[]).map(s => (
                    <Link key={s} href={feedHref({ source: s, category })} aria-current={source === s ? "page" : undefined}>
                        {SOURCE_LABELS[s]}
                    </Link>
                ))}
            </nav>

            <nav className="filters categories" aria-label="Filter by category">
                <Link href={feedHref({ source })} aria-current={!category ? "page" : undefined}>
                    All topics
                </Link>
                {CATEGORIES.map(c => (
                    <Link key={c} href={feedHref({ source, category: c })} aria-current={category === c ? "page" : undefined}>
                        {c}
                    </Link>
                ))}
            </nav>

            {error && <p className="notice">Database unavailable: {error}</p>}

            {page && page.items.length === 0 && (
                <p className="notice">
                    No items yet. Run <code>npm run ingest</code> to fetch the latest data.
                </p>
            )}

            {page && page.items.length > 0 && (
                <ol className="feed">
                    {page.items.map(item => (
                        <li key={item.id}>
                            <a className="title" href={item.url} target="_blank" rel="noreferrer">
                                {item.title}
                            </a>
                            <ItemMeta item={item} />
                        </li>
                    ))}
                </ol>
            )}

            {page?.nextCursor && (
                <div className="pager">
                    <Link href={feedHref({ source, category, cursor: page.nextCursor })}>Older →</Link>
                </div>
            )}
        </main>
    );
}
