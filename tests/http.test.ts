import { describe, expect, it, vi } from "vitest";

import { backoffDelay, fetchJson, HttpError, parseRetryAfter } from "../src/lib/http";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function harness(responses: Array<Response | Error>) {
    const calls: string[] = [];
    const sleeps: number[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
        calls.push(String(url));
        const next = responses.shift();
        if (!next) throw new Error("no more responses");
        if (next instanceof Error) throw next;
        return next;
    }) as unknown as typeof fetch;
    const sleep = async (ms: number) => {
        sleeps.push(ms);
    };
    return { calls, sleeps, options: { fetchImpl, sleep, random: () => 0.5, now: () => 0 } };
}

describe("fetchJson", () => {
    it("returns parsed JSON on success without retrying", async () => {
        const h = harness([json({ ok: true })]);
        await expect(fetchJson("https://api.test/x", {}, h.options)).resolves.toEqual({ ok: true });
        expect(h.calls).toHaveLength(1);
        expect(h.sleeps).toEqual([]);
    });

    it("retries 503 then succeeds, using exponential backoff with jitter", async () => {
        const h = harness([json({}, 503), json({}, 503), json({ ok: 1 })]);
        await expect(fetchJson("https://api.test/x", {}, { ...h.options, baseDelayMs: 100 })).resolves.toEqual({ ok: 1 });
        expect(h.calls).toHaveLength(3);
        // attempt 0: 100 → 50 + 50*0.5 = 75; attempt 1: 200 → 100 + 100*0.5 = 150
        expect(h.sleeps).toEqual([75, 150]);
    });

    it("honors Retry-After on 429, capped at maxDelayMs", async () => {
        const h = harness([json({}, 429, { "retry-after": "2" }), json({}, 429, { "retry-after": "999" }), json({ ok: 1 })]);
        await fetchJson("https://api.test/x", {}, { ...h.options, maxDelayMs: 5_000 });
        expect(h.sleeps).toEqual([2_000, 5_000]);
    });

    it("does not retry non-retryable 4xx", async () => {
        const h = harness([json({ message: "bad" }, 422)]);
        await expect(fetchJson("https://api.test/x", {}, h.options)).rejects.toBeInstanceOf(HttpError);
        expect(h.calls).toHaveLength(1);
    });

    it("retries network errors and gives up after the retry budget", async () => {
        const h = harness([new TypeError("fetch failed"), new TypeError("fetch failed"), new TypeError("fetch failed")]);
        await expect(fetchJson("https://api.test/x", {}, { ...h.options, retries: 2 })).rejects.toThrow(
            /failed after 3 attempt\(s\): fetch failed/
        );
        expect(h.calls).toHaveLength(3);
        expect(h.sleeps).toHaveLength(2);
    });

    it("aborts a hanging request after timeoutMs", async () => {
        const fetchImpl = ((_url: string, init?: RequestInit) =>
            new Promise((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
            })) as unknown as typeof fetch;
        await expect(
            fetchJson("https://api.test/slow", {}, { fetchImpl, retries: 0, timeoutMs: 20, sleep: async () => {} })
        ).rejects.toThrow(/aborted/);
    });
});

describe("backoff helpers", () => {
    it("caps exponential growth at maxDelayMs", () => {
        expect(backoffDelay(10, 500, 10_000, () => 1)).toBe(10_000);
        expect(backoffDelay(0, 500, 10_000, () => 0)).toBe(250);
    });

    it("parses Retry-After as seconds or HTTP date", () => {
        expect(parseRetryAfter("3", 0)).toBe(3_000);
        expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6_000);
        expect(parseRetryAfter("soon", 0)).toBeUndefined();
        expect(parseRetryAfter(null, 0)).toBeUndefined();
    });
});
