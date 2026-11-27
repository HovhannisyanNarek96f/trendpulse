import type { FeedItem } from "../items/repository";

export const SOURCE_LABELS = { hackernews: "Hacker News", github: "GitHub" } as const;

export function timeAgo(date: Date, now = Date.now()): string {
    const minutes = Math.round((now - date.getTime()) / 60_000);
    if (minutes < 60) return `${Math.max(minutes, 1)}m ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 48) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
}

export function scoreLabel(item: Pick<FeedItem, "source" | "score">): string {
    return item.source === "github" ? `★ ${item.score.toLocaleString("en-US")}` : `${item.score} points`;
}
