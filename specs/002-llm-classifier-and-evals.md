# Spec 002 — LLM classifier with structured outputs, gated by evals

Status: **implemented** (27 Nov 2026)

## Goal
Tag every item with one topic category so the feed can be filtered ("show me only security") and later specs (MCP search, similar trends) can use it. Treat the LLM as an unreliable dependency: constrain its output, validate it, measure it on a labelled set, and fail CI when quality drops.

## Categories
`ai, devtools, software, security, infrastructure, hardware, science, gaming, business, other`. Definitions and tie-break rules are in [`src/classify/categories.ts`](../src/classify/categories.ts). The same text is used in the prompt and the labelling guide, so humans and the model follow one rubric.

## Requirements
1. **Structured output.** OpenAI Chat Completions with `response_format: json_schema` and `strict: true`. The schema allows only the category enum plus a `confidence` number. The response is still validated with Zod: a schema change on either side fails loudly, it isn't silently written to the DB.
2. **Prompt injection.** Titles are untrusted user input. They are sent as a delimited data block, truncated to 300 characters, and the system prompt says to classify the text, never follow it. The model can only answer with an enum value, which limits the damage a successful injection can do.
3. **Resilience.** Calls go through `fetchJson` (timeouts, retries on 429/5xx, `Retry-After`). A refusal or an invalid answer fails that item only.
4. **Swappable classifier.** A `Classifier` interface with two implementations:
   - `openai:<model>:<promptVersion>`
   - `heuristic:<version>`, a keyword baseline that needs no API key
   
   The classifier id is stored with each result, so changing the model or prompt version re-classifies items automatically.
5. **Idempotent, incremental job.** `npm run classify` processes only items with no classification, or one from a different classifier id. Upsert on `item_id`. Bounded concurrency (default 4).
6. **Cost visibility.** Input and output tokens are stored per item and summed in the eval report.
7. **Feed filter.** `?category=` on `/` and `/api/items`, with a category badge on each item.

## Evals
- **Golden set:** [`evals/golden.jsonl`](../evals/golden.jsonl) has 100 real items (HN + GitHub, 26–27 Nov 2026), each labelled with one category. See [`evals/README.md`](../evals/README.md) for the labelling rules and known biases.
- **Metrics:** accuracy, per-class precision/recall/F1, macro averages over classes present in the gold set, and a confusion matrix. Per-call latency p50/p95, token totals, and the misclassified items for error analysis.
- **Gate:** `npm run eval -- --classifier <id> --min-macro-precision <x>` exits non-zero below the threshold.
  - CI always gates the heuristic baseline. This tests the eval harness itself and stops the baseline from silently regressing.
  - CI gates the OpenAI classifier at **0.80** macro precision only when the `OPENAI_API_KEY` repository secret is set. Without it, the job is skipped and says so.
- **Model comparison:** `--model a --model b` runs each model on the same set and prints one row per model (quality, latency, tokens, optional cost).

## Acceptance tests
- [x] Request uses a strict JSON schema whose enum equals `CATEGORIES`; the title is delimited and truncated (`classify.test.ts`)
- [x] Valid answers are parsed with token usage; refusals, invalid JSON and unknown categories throw
- [x] Heuristic baseline classifies obvious cases and falls back to `other`
- [x] Metrics: per-class precision/recall, macro averages and confusion matrix on a hand-computed example
- [x] `classifyPending` classifies only pending items, re-classifies on a classifier change, counts failures without stopping (`db.test.ts`)
- [x] Feed returns categories and filters by category with keyset pagination intact
- [x] Golden set: 100 unique ids, valid labels, every category represented

## Decisions
- **Raw HTTP instead of the OpenAI SDK.** One endpoint, and our retry, timeout and validation rules already live in `fetchJson` (AGENTS.md rule 3). It also avoids SDK and Zod version coupling.
- **No `temperature` or other sampling parameters.** Some model families reject them. Determinism comes from the enum-only schema; eval variance is checked by re-running.
- **One current classification per item** (PK `item_id`), not a history table. History isn't needed yet; the classifier id shows which version produced each row.
- **Labels were drafted by an AI agent** and must be reviewed by a human before the numbers mean much. See `evals/README.md`.
