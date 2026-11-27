import type { Category } from "../src/db/schema";
import type { NormalizedItem } from "../src/sources/types";

const base = Date.UTC(2026, 10, 27, 12, 0, 0);
const at = (minutesAgo: number) => new Date(base - minutesAgo * 60_000);

type SeedItem = NormalizedItem & { category: Category };

const named: Array<[string, NormalizedItem["source"], Category]> = [
    ["Postgres vector search with pgvector", "hackernews", "infrastructure"],
    ["pgvector vector search tuning for Postgres", "hackernews", "infrastructure"],
    ["Critical OpenSSH vulnerability allows remote root", "hackernews", "security"],
    ["acme/agent-kit: Toolkit for building MCP servers", "github", "ai"],
    ["Chocolate cake recipe", "hackernews", "other"],
];

/** 35 items (feed pages are 30), newest first by index; categories and sources are mixed. */
export const SEED: SeedItem[] = [
    ...named.map(([title, source, category], i) => ({
        source,
        externalId: `seed-${i + 1}`,
        title,
        url: `https://example.com/seed-${i + 1}`,
        author: "seed",
        score: 500 - i,
        publishedAt: at(i),
        category,
    })),
    ...Array.from({ length: 30 }, (_, i): SeedItem => {
        const n = i + 6;
        const source = n % 3 === 0 ? "github" : "hackernews";
        return {
            source,
            externalId: `seed-${n}`,
            title: `Filler story number ${n}`,
            url: `https://example.com/seed-${n}`,
            author: "seed",
            score: 100 + n,
            publishedAt: at(n * 10),
            category: n % 2 === 0 ? "devtools" : "science",
        };
    }),
];
