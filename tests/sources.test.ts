import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { buildGithubUrl, parseGithub } from "../src/sources/github";
import { buildHackerNewsUrl, HN_MIN_POINTS, parseHackerNews } from "../src/sources/hackernews";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

describe("Hacker News adapter", () => {
    it("normalizes valid stories and skips untitled or malformed hits", () => {
        const { items, skipped } = parseHackerNews(fixture("hackernews.json"));
        expect(items.map(i => i.externalId)).toEqual(["41000001", "41000002"]);
        expect(skipped).toBeGreaterThan(0);
        expect(items[0]).toMatchObject({
            source: "hackernews",
            title: "Show HN: A tiny vector database in Rust",
            url: "https://example.com/vecdb",
            score: 312,
            author: "alice",
        });
        expect(items[0]!.publishedAt.toISOString()).toBe(new Date(1764150000 * 1000).toISOString());
    });

    it("links URL-less stories to the HN discussion", () => {
        const { items } = parseHackerNews(fixture("hackernews.json"));
        expect(items[1]!.url).toBe("https://news.ycombinator.com/item?id=41000002");
    });

    it("never emits non-http(s) URLs (stored XSS guard)", () => {
        const base = { title: "t", author: "x", points: 100, created_at_i: 1764150000 };
        const { items } = parseHackerNews({
            hits: [
                { ...base, objectID: "1", url: "javascript:alert(document.cookie)" },
                { ...base, objectID: "2", url: "data:text/html,<script>alert(1)</script>" },
                { ...base, objectID: "3", url: "http://example.com/ok" },
            ],
        });
        expect(items.map(i => i.url)).toEqual([
            "https://news.ycombinator.com/item?id=1",
            "https://news.ycombinator.com/item?id=2",
            "http://example.com/ok",
        ]);
    });

    it("rejects a response without a hits array", () => {
        expect(() => parseHackerNews({ unexpected: true })).toThrow();
    });

    it("builds a query filtered by points and a 48h window", () => {
        const url = new URL(buildHackerNewsUrl(new Date("2026-11-26T12:00:00Z")));
        const since = Date.parse("2026-11-24T12:00:00Z") / 1000;
        expect(url.searchParams.get("numericFilters")).toBe(`points>=${HN_MIN_POINTS},created_at_i>${since}`);
    });
});

describe("GitHub adapter", () => {
    it("normalizes repos, uses description in the title, and skips malformed records", () => {
        const { items, skipped } = parseGithub(fixture("github.json"));
        expect(items).toHaveLength(2);
        expect(skipped).toBeGreaterThan(0);
        expect(items[0]).toMatchObject({
            source: "github",
            externalId: "900001",
            title: "acme/agent-kit: Toolkit for building MCP servers",
            score: 4210,
            author: "acme",
        });
        expect(items[1]).toMatchObject({ title: "solo/no-description", author: null });
    });

    it("skips repos whose html_url is not an https github.com link", () => {
        const repo = {
            id: 1,
            full_name: "a/b",
            description: null,
            stargazers_count: 1,
            created_at: "2026-11-20T00:00:00Z",
            owner: { login: "a" },
        };
        const { items, skipped } = parseGithub({
            items: [
                { ...repo, id: 1, html_url: "javascript:alert(1)" },
                { ...repo, id: 2, html_url: "https://evil.example/a/b" },
                { ...repo, id: 3, html_url: "https://github.com/a/b" },
            ],
        });
        expect(items.map(i => i.externalId)).toEqual(["3"]);
        expect(skipped).toBe(2);
    });

    it("uses an overridable endpoint (failure drills)", () => {
        expect(buildGithubUrl(new Date(), "http://localhost:4010/github").startsWith("http://localhost:4010/github?q=")).toBe(true);
        expect(buildHackerNewsUrl(new Date(), "http://localhost:4010/hn").startsWith("http://localhost:4010/hn?tags=")).toBe(true);
    });

    it("searches repos created in the last 7 days, most stars first", () => {
        const url = new URL(buildGithubUrl(new Date("2026-11-26T12:00:00Z")));
        expect(url.searchParams.get("q")).toBe("created:>2026-11-19");
        expect(url.searchParams.get("sort")).toBe("stars");
    });
});
