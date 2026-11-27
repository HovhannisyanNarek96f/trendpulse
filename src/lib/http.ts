import type { Span } from "@opentelemetry/api";

import { withSpan } from "../telemetry/tracing";

export class HttpError extends Error {
    constructor(
        readonly status: number,
        readonly url: string,
        message: string
    ) {
        super(message);
        this.name = "HttpError";
    }
}

export interface RetryOptions {
    /** Extra attempts after the first one. */
    retries?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
    /** Per-attempt timeout. */
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
    now?: () => number;
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Exponential backoff with "equal jitter": half fixed, half random, capped. */
export function backoffDelay(attempt: number, baseDelayMs: number, maxDelayMs: number, random: () => number): number {
    const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
    return Math.round(exp / 2 + (exp / 2) * random());
}

/** Parses Retry-After (seconds or HTTP date). Returns undefined when absent or invalid. */
export function parseRetryAfter(header: string | null, now: number): number | undefined {
    if (!header) return undefined;
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
    const date = Date.parse(header);
    if (Number.isNaN(date)) return undefined;
    return Math.max(0, date - now);
}

/**
 * Fetch a JSON document with timeouts and bounded retries. Only use it for idempotent requests
 * (GET, or a POST with no side effects such as an LLM completion): a retried request may run twice.
 * Retries: network errors, timeouts, 408/425/429/5xx. Honors Retry-After (capped at maxDelayMs).
 * Never retries other 4xx: those are our bug or a permanent condition.
 */
export async function fetchJson(url: string, init: RequestInit = {}, options: RetryOptions = {}): Promise<unknown> {
    const method = (init.method ?? "GET").toUpperCase();
    const target = new URL(url);
    // Query strings can carry user input; record host and path only.
    const attributes = { "http.request.method": method, "server.address": target.host, "url.path": target.pathname };
    return withSpan(`HTTP ${method} ${target.host}`, attributes, span => fetchJsonWithRetries(url, method, init, options, span));
}

async function fetchJsonWithRetries(
    url: string,
    method: string,
    init: RequestInit,
    options: RetryOptions,
    span: Span
): Promise<unknown> {
    const {
        retries = 3,
        baseDelayMs = 500,
        maxDelayMs = 10_000,
        timeoutMs = 10_000,
        fetchImpl = fetch,
        sleep = defaultSleep,
        random = Math.random,
        now = Date.now,
    } = options;

    for (let attempt = 0; ; attempt++) {
        span.setAttribute("http.request.resend_count", attempt);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const res = await fetchImpl(url, { ...init, signal: controller.signal });
            span.setAttribute("http.response.status_code", res.status);

            if (res.ok) return await res.json();

            if (RETRYABLE_STATUS.has(res.status) && attempt < retries) {
                const retryAfter = parseRetryAfter(res.headers.get("retry-after"), now());
                const delay = Math.min(maxDelayMs, retryAfter ?? backoffDelay(attempt, baseDelayMs, maxDelayMs, random));
                await sleep(delay);
                continue;
            }

            throw new HttpError(res.status, url, `${method} ${url} failed with ${res.status} after ${attempt + 1} attempt(s)`);
        } catch (error) {
            if (error instanceof HttpError) throw error;
            if (attempt >= retries) {
                const reason = error instanceof Error ? error.message : String(error);
                throw new Error(`${method} ${url} failed after ${attempt + 1} attempt(s): ${reason}`);
            }
            await sleep(backoffDelay(attempt, baseDelayMs, maxDelayMs, random));
        } finally {
            clearTimeout(timer);
        }
    }
}
