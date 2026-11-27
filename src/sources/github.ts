import { z } from "zod";

import { fetchJson } from "../lib/http";
import type { FetchContext, FetchResult, NormalizedItem } from "./types";

export const GITHUB_API = "https://api.github.com/search/repositories";
export const GITHUB_LOOKBACK_DAYS = 7;
const MAX_TITLE = 200;

const repoSchema = z.object({
    id: z.number(),
    full_name: z.string(),
    // Defense in depth: only https links to github.com are rendered as hrefs.
    html_url: z.url({ protocol: /^https$/, hostname: /^github\.com$/ }),
    description: z.string().nullable(),
    stargazers_count: z.number(),
    created_at: z.string(),
    owner: z.object({ login: z.string() }).nullable(),
});

export const githubResponseSchema = z.object({ items: z.array(z.unknown()) });

/** "Trending" approximation: repos created in the last week, most-starred first. */
export function buildGithubUrl(now: Date, endpoint = GITHUB_API): string {
    const since = new Date(now.getTime() - GITHUB_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
    const params = new URLSearchParams({ q: `created:>${since}`, sort: "stars", order: "desc", per_page: "50" });
    return `${endpoint}?${params.toString()}`;
}

export function parseGithub(body: unknown): FetchResult {
    const { items } = githubResponseSchema.parse(body);
    const out: NormalizedItem[] = [];
    let skipped = 0;

    for (const raw of items) {
        const parsed = repoSchema.safeParse(raw);
        if (!parsed.success) {
            skipped++;
            continue;
        }
        const repo = parsed.data;

        const title = repo.description ? `${repo.full_name}: ${repo.description}` : repo.full_name;
        out.push({
            source: "github",
            externalId: String(repo.id),
            title: title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title,
            url: repo.html_url,
            author: repo.owner?.login ?? null,
            score: repo.stargazers_count,
            publishedAt: new Date(repo.created_at),
        });
    }
    return { items: out, skipped };
}

export async function fetchGithub(ctx: FetchContext): Promise<FetchResult> {
    const token = ctx.env?.GITHUB_TOKEN;
    const headers: Record<string, string> = {
        Accept: "application/vnd.github+json",
        "User-Agent": "trendpulse",
        "X-GitHub-Api-Version": "2022-11-28",
    };
    // Optional: raises the search rate limit from 10 to 30 requests/minute.
    if (token) headers.Authorization = `Bearer ${token}`;

    const body = await fetchJson(buildGithubUrl(ctx.now, ctx.env?.GITHUB_API_URL || GITHUB_API), { headers }, ctx.http);
    return parseGithub(body);
}
