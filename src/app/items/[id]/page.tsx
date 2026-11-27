import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getDb } from "../../../db/client";
import { getItem, similarItems } from "../../../items/similar";
import { ItemMeta } from "../../ItemMeta";

export const dynamic = "force-dynamic";

async function load(rawId: string) {
    const id = Number(rawId);
    if (!Number.isSafeInteger(id) || id <= 0) notFound();
    const db = getDb();
    const item = await getItem(db, id);
    if (!item) notFound();
    return { item, similar: await similarItems(db, id, { limit: 8 }) };
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
    const { item } = await load((await params).id);
    return { title: `${item.title} · TrendPulse` };
}

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
    const { item, similar } = await load((await params).id);

    return (
        <main>
            <p className="back">
                <Link href="/">← Feed</Link>
            </p>
            <h1 className="item-title">
                <a href={item.url} target="_blank" rel="noreferrer">
                    {item.title}
                </a>
            </h1>
            <ItemMeta item={item} showDetails={false} />

            <h2>Similar trends</h2>
            {similar === null && (
                <p className="notice">
                    Not embedded yet. Run <code>npm run embed</code>.
                </p>
            )}
            {similar && similar.length === 0 && <p className="notice">No other embedded items yet.</p>}
            {similar && similar.length > 0 && (
                <ol className="feed" aria-label="Similar trends">
                    {similar.map(s => (
                        <li key={s.id}>
                            <a className="title" href={s.url} target="_blank" rel="noreferrer">
                                {s.title}
                            </a>
                            <div className="similarity">{Math.round(s.similarity * 100)}% similar</div>
                            <ItemMeta item={s} />
                        </li>
                    ))}
                </ol>
            )}
        </main>
    );
}
