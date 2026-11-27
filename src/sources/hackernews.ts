import { z } from "zod";

import { fetchJson } from "../lib/http";
import type { FetchContext, FetchResult, NormalizedItem } from "./types";

export const HN_API = "https://hn.algolia.com/api/v1/search_by_date";
export const HN_MIN_POINTS = 50;
export const HN_LOOKBACK_HOURS = 48;

// Only http(s) links reach the page: blocks javascript:/data: URLs in user-submitted stories (stored XSS).
const httpUrl = z.url({ protocol: /^https?$/ });

const hitSchema = z.object({
    objectID: z.string(),
    title: z.string().nullable().optional(),
    url: z.string().nullable().optional(),
    author: z.string().nullable().optional(),
    points: z.number().nullable().optional(),
    created_at_i: z.number(),
});

export const hnResponseSchema = z.object({ hits: z.array(z.unknown()) });

/** `endpoint` is overridable (HN_API_URL) so failure drills can point at a fake upstream. */
export function buildHackerNewsUrl(now: Date, endpoint = HN_API): string {
    const since = Math.floor(now.getTime() / 1000) - HN_LOOKBACK_HOURS * 3600;
    const params = new URLSearchParams({
        tags: "story",
        numericFilters: `points>=${HN_MIN_POINTS},created_at_i>${since}`,
        hitsPerPage: "100",
    });
    return `${endpoint}?${params.toString()}`;
}

/**
 * Validates each hit on its own: one malformed record is skipped, not allowed to fail the run.
 * Stories without a URL (Ask HN etc.) link to the HN discussion.
 */
export function parseHackerNews(body: unknown): FetchResult {
    const { hits } = hnResponseSchema.parse(body);
    const out: NormalizedItem[] = [];
    let skipped = 0;

    for (const raw of hits) {
        const parsed = hitSchema.safeParse(raw);
        if (!parsed.success || !parsed.data.title) {
            skipped++;
            continue;
        }
        const hit = parsed.data;

        const discussion = `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.objectID)}`;
        out.push({
            source: "hackernews",
            externalId: hit.objectID,
            title: hit.title!.trim(),
            url: hit.url && httpUrl.safeParse(hit.url).success ? hit.url : discussion,
            author: hit.author ?? null,
            score: hit.points ?? 0,
            publishedAt: new Date(hit.created_at_i * 1000),
        });
    }
    return { items: out, skipped };
}

export async function fetchHackerNews(ctx: FetchContext): Promise<FetchResult> {
    const body = await fetchJson(buildHackerNewsUrl(ctx.now, ctx.env?.HN_API_URL || HN_API), {}, ctx.http);
    return parseHackerNews(body);
}
