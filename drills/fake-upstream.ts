import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

/**
 * Fake upstream for failure drills (docs/FAILURE_DRILLS.md). Mimics the three external APIs
 * TrendPulse calls and can be switched into failure modes while it runs:
 *
 *   npm run drills:upstream                      # starts on :4010 in mode "ok"
 *   curl -X POST localhost:4010/__mode/503       # switch mode
 *   curl localhost:4010/__mode                   # show mode + modes
 *
 * Every request is logged, so you can count retries yourself.
 */

const MODES = {
    ok: "normal responses",
    "503": "every request fails with 503 (retried, then the run fails)",
    flaky: "first 2 requests per endpoint fail with 503, then OK (retries recover)",
    "429": "first request per endpoint gets 429 + Retry-After: 2, then OK",
    slow: "responses take 15 s (longer than the 10 s client timeout)",
    "404": "every request fails with 404 (must NOT be retried)",
    "schema-change": "records renamed fields (title→story_title, html_url→url): records skipped",
    "envelope-change": "top-level array renamed (hits→results, items→repositories): run fails",
    "llm-bad-category": "chat completion answers with an unknown category",
    "llm-refusal": "chat completion refuses",
    "llm-not-json": "chat completion returns prose instead of JSON",
} as const;
type Mode = keyof typeof MODES;

const PORT = Number(process.env.PORT ?? 4010);
let mode: Mode = (process.argv[2] as Mode) in MODES ? (process.argv[2] as Mode) : "ok";
const counters = new Map<string, number>();
let requestNo = 0;

const now = () => Math.floor(Date.now() / 1000);

function hnBody(): unknown {
    const hits = Array.from({ length: 20 }, (_, i) => {
        const base = { objectID: `drill-${i + 1}`, author: "drill", points: 100 + i, created_at_i: now() - i * 600 };
        const title = `Drill story ${i + 1}: Postgres, queues and retries`;
        const url = `https://example.com/drill/${i + 1}`;
        return mode === "schema-change" ? { ...base, story_title: title, story_url: url } : { ...base, title, url };
    });
    return mode === "envelope-change" ? { results: hits } : { hits };
}

function githubBody(): unknown {
    const items = Array.from({ length: 10 }, (_, i) => {
        const base = {
            id: 990_000 + i,
            full_name: `drill/repo-${i + 1}`,
            description: "A repository served by the fake upstream",
            stargazers_count: 1000 - i,
            created_at: new Date(Date.now() - i * 3_600_000).toISOString(),
            owner: { login: "drill" },
        };
        const link = `https://github.com/drill/repo-${i + 1}`;
        return mode === "schema-change" ? { ...base, url: link } : { ...base, html_url: link };
    });
    return mode === "envelope-change" ? { repositories: items } : { total_count: items.length, items };
}

function chatBody(): unknown {
    const message =
        mode === "llm-refusal"
            ? { content: null, refusal: "I can't help with that." }
            : mode === "llm-not-json"
              ? { content: "This looks like a security story to me." }
              : { content: JSON.stringify({ category: mode === "llm-bad-category" ? "politics" : "security", confidence: 0.9 }) };
    return { choices: [{ message }], usage: { prompt_tokens: 420, completion_tokens: 12 } };
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);

    if (url.pathname === "/__mode") return send(res, 200, { mode, modes: MODES });
    if (url.pathname.startsWith("/__mode/") && req.method === "POST") {
        const next = url.pathname.slice("/__mode/".length) as Mode;
        if (!(next in MODES)) return send(res, 400, { error: `unknown mode ${next}`, modes: Object.keys(MODES) });
        mode = next;
        counters.clear();
        console.log(`\n=== mode → ${mode}: ${MODES[mode]} ===`);
        return send(res, 200, { mode });
    }

    const endpoint = url.pathname.startsWith("/hn") ? "hn" : url.pathname.startsWith("/github") ? "github" : url.pathname.endsWith("/chat/completions") ? "openai" : null;
    if (!endpoint) return send(res, 404, { error: "unknown path" });

    const n = (counters.get(endpoint) ?? 0) + 1;
    counters.set(endpoint, n);
    const log = (status: number | string) =>
        console.log(`#${++requestNo} ${new Date().toISOString().slice(11, 23)} ${req.method} ${endpoint} (call ${n}) mode=${mode} → ${status}`);

    if (mode === "503" || (mode === "flaky" && n <= 2)) {
        log(503);
        return send(res, 503, { error: "service unavailable (fake)" });
    }
    if (mode === "429" && n === 1) {
        log("429 Retry-After: 2");
        return send(res, 429, { error: "rate limited (fake)" }, { "retry-after": "2" });
    }
    if (mode === "404") {
        log(404);
        return send(res, 404, { error: "not found (fake)" });
    }
    if (mode === "slow") {
        log("sleeping 15 s");
        await new Promise(resolve => setTimeout(resolve, 15_000));
        if (res.destroyed) return console.log(`   …client gave up (timeout) on call ${n}`);
    }

    const body = endpoint === "hn" ? hnBody() : endpoint === "github" ? githubBody() : chatBody();
    log(200);
    send(res, 200, body);
}

createServer((req, res) => {
    handle(req, res).catch(error => {
        console.error(error);
        send(res, 500, { error: "fake upstream crashed" });
    });
}).listen(PORT, () => {
    console.log(`fake upstream on http://localhost:${PORT} · mode=${mode}`);
    console.log(`  HN_API_URL=http://localhost:${PORT}/hn  GITHUB_API_URL=http://localhost:${PORT}/github  OPENAI_BASE_URL=http://localhost:${PORT}/v1`);
    console.log(`  switch: curl -X POST localhost:${PORT}/__mode/<${Object.keys(MODES).join("|")}>`);
});
