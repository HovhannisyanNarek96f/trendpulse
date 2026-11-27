import { expect, test } from "@playwright/test";

import { SEED } from "./seed";

const titles = (page: import("@playwright/test").Page) => page.locator("ol.feed > li > a.title");

test.describe("feed", () => {
    test("shows the newest 30 items and pages to the rest without overlap", async ({ page }) => {
        await page.goto("/");
        await expect(page.getByRole("heading", { name: "TrendPulse" })).toBeVisible();

        const first = await titles(page).allTextContents();
        expect(first).toHaveLength(30);
        expect(first[0]).toBe(SEED[0]!.title);

        await page.getByRole("link", { name: "Older →" }).click();
        await expect(page).toHaveURL(/cursor=/);
        const second = await titles(page).allTextContents();
        expect(second).toHaveLength(SEED.length - 30);
        expect(second.filter(t => first.includes(t))).toEqual([]);
        await expect(page.getByRole("link", { name: "Older →" })).toHaveCount(0);
    });

    test("filters by source and category, and the filters combine", async ({ page }) => {
        await page.goto("/");
        await page.getByRole("navigation", { name: "Filter by source" }).getByRole("link", { name: "GitHub" }).click();
        await expect(page).toHaveURL(/source=github/);
        await expect(page.locator("ol.feed .badge.hackernews")).toHaveCount(0);

        await page.getByRole("navigation", { name: "Filter by category" }).getByRole("link", { name: "ai", exact: true }).click();
        await expect(page).toHaveURL(/source=github.*category=ai|category=ai.*source=github/);
        await expect(titles(page)).toHaveText(["acme/agent-kit: Toolkit for building MCP servers"]);
        await expect(
            page.getByRole("navigation", { name: "Filter by category" }).getByRole("link", { name: "ai", exact: true })
        ).toHaveAttribute("aria-current", "page");
    });

    test("ignores invalid query parameters instead of failing", async ({ page }) => {
        const response = await page.goto("/?category=politics&limit=999");
        expect(response?.status()).toBe(200);
        await expect(titles(page)).toHaveCount(30);
    });

    test("has no horizontal scroll at any viewport", async ({ page }) => {
        await page.goto("/");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(0);
    });
});

test.describe("item page", () => {
    test("shows the item with its most similar trends first", async ({ page }) => {
        await page.goto("/?category=infrastructure");
        await page.locator("ol.feed > li").filter({ hasText: "Postgres vector search with pgvector" }).getByRole("link", { name: "similar" }).click();

        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Postgres vector search with pgvector");
        await expect(page).toHaveTitle(/Postgres vector search with pgvector · TrendPulse/);
        const similar = page.getByRole("list", { name: "Similar trends" }).locator("> li");
        await expect(similar.first()).toContainText("pgvector vector search tuning for Postgres");
        await expect(similar.first()).toContainText("% similar");
    });

    test("returns 404 for an unknown item", async ({ page }) => {
        const response = await page.goto("/items/999999");
        expect(response?.status()).toBe(404);
    });
});

test.describe("API", () => {
    test("validates input and reports health", async ({ request }) => {
        expect((await request.get("/api/items?limit=500")).status()).toBe(400);
        expect((await request.get("/api/items?cursor=garbage")).status()).toBe(400);
        expect((await request.get("/api/items/abc/similar")).status()).toBe(400);
        expect((await request.get("/api/items/999999/similar")).status()).toBe(404);

        const page = await (await request.get("/api/items?category=security&limit=5")).json();
        expect(page.items.map((i: { title: string }) => i.title)).toEqual(["Critical OpenSSH vulnerability allows remote root"]);

        const health = await request.get("/api/health");
        expect(health.status()).toBe(200);
        expect(await health.json()).toMatchObject({ status: "ok", db: "ok" });
    });
});
