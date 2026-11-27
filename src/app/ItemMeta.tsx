import Link from "next/link";

import type { FeedItem } from "../items/repository";
import { scoreLabel, SOURCE_LABELS, timeAgo } from "./format";

export function ItemMeta({ item, showDetails = true }: { item: FeedItem; showDetails?: boolean }) {
    return (
        <div className="meta">
            <span className={`badge ${item.source}`}>{SOURCE_LABELS[item.source]}</span>
            {item.category && <span className="badge category">{item.category}</span>}
            {scoreLabel(item)}
            {item.author ? ` · ${item.author}` : ""} · {timeAgo(item.publishedAt)}
            {showDetails && (
                <>
                    {" · "}
                    <Link href={`/items/${item.id}`}>similar</Link>
                </>
            )}
        </div>
    );
}
