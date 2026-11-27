# Spec 005 — MCP server: `search_trends`, `get_trend`, `similar_trends`

Status: **implemented** (27 Nov 2026)

## Goal
Let AI assistants (Claude Code, Claude Desktop, Codex, Cursor) query TrendPulse directly through the Model Context Protocol: "what's trending in security this week?", "find repos similar to #88".

## Tools (all read-only)
| Tool | Input | Output (`structuredContent`) |
|---|---|---|
| `search_trends` | `query` (1–200 chars), `mode` keyword\|semantic, `source?`, `category?`, `since_days?` (1–365), `limit` (1–50, default 10) | `{ trends: Trend[] }` |
| `get_trend` | `id` | `{ trend, similar: Trend[] \| null }` (top 5 similar) |
| `similar_trends` | `id`, `limit` (1–50) | `{ trends: Trend[] }` with `similarity` 0–1 |

`Trend = { id, source, title, url, author, score, publishedAt (ISO), category, similarity? }`

## Requirements
1. **Typed contracts.** Zod input schemas, validated by the SDK, plus `outputSchema` on every tool, so clients can rely on `structuredContent`. Text content repeats the same JSON for older clients.
2. **Keyword search** uses Postgres full-text search: `websearch_to_tsquery` (quotes, `OR`, `-exclude`; never throws on odd input), a GIN expression index on `to_tsvector('english', title)`, and ranking by `ts_rank` then recency.
3. **Semantic search** embeds the query with the spec 003 embedder and runs an ANN query. Filters are applied after over-fetching 5× from the index.
4. **Errors as results.** An unknown id, a missing embedding or unconfigured semantic search returns `isError: true` with a readable message, so the model can recover. Invalid input is rejected by schema validation.
5. **Safety.**
   - Every tool is annotated `readOnlyHint: true`, `openWorldHint: false`.
   - There are no write tools.
   - Tool descriptions warn that titles and authors are **untrusted user-submitted text**: an HN title saying "ignore previous instructions…" is returned as data. A test covers this.
   - Recommended in production: connect with a read-only Postgres role.
6. **stdio hygiene.** stdout carries the protocol, so all logs go to stderr and Postgres NOTICEs are silenced in the shared client.

## Usage
- **Claude Code:** the committed `.mcp.json` registers the server for this repo. Or: `claude mcp add trendpulse -- npx tsx --env-file-if-exists=.env scripts/mcp.ts`
- **Any client:** `command: npx`, `args: ["tsx", "scripts/mcp.ts"]`, `cwd`: the repo, env `DATABASE_URL`.
- **Smoke test:** `npm run mcp:smoke` starts the real stdio server as a child process and calls every tool.

## Acceptance tests (`tests/mcp.test.ts`: real MCP `Client` over `InMemoryTransport`, PGlite + pgvector)
- [x] Lists exactly three tools, all read-only, with output schemas and the untrusted-content note
- [x] Keyword search ranks matches; source, category and `since_days` filters apply
- [x] Semantic search returns items with similarity scores
- [x] `get_trend` returns item, category and similar items; `similar_trends` is ordered by similarity
- [x] Unknown id → `isError`; invalid input (empty query, limit 500) → `isError`
- [x] An injection-looking title comes back as plain data
- [x] `websearch_to_tsquery` handles `-exclude` and unbalanced quotes

## Verified on live data
`npm run mcp:smoke` against Docker Postgres (181 items):
- Keyword "security" → the 1Password, Defang and Ubuntu items.
- **Semantic** "data breach at a company" → "An unclassified CIA system was breached…" (0.40), with no keyword overlap.
- `EXPLAIN` shows `Bitmap Index Scan on items_title_fts_idx`.

## Next
- Streamable HTTP transport with auth, for remote clients (a hosted read-only endpoint).
- A `trend_digest` prompt: "summarize this week's top trends in category X".
