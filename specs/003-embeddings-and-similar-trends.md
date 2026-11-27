# Spec 003 — Embeddings in pgvector and "similar trends"

Status: **implemented** (27 Nov 2026)

## Goal
For any item, show the items that are most similar in meaning, not just items that share keywords. This is the base for semantic search in the MCP server (spec 005) and for clustering related items into one trend later.

## Requirements
1. **Vector storage in Postgres.** `item_embeddings(item_id PK → items ON DELETE CASCADE, model, embedding vector(384), embedded_at)`. pgvector is enabled by a custom migration. Local and CI Postgres use the `pgvector/pgvector:pg16` image.
2. **ANN index.** HNSW with `vector_cosine_ops`. Similarity queries are written in the shape the index can serve: `ORDER BY embedding <=> $constant LIMIT k`.
3. **Embedding model.** Local `all-MiniLM-L6-v2` (384 dims, quantized ONNX, ~23 MB) through `@huggingface/transformers`:
   - no API key or per-call cost
   - runs in CI
   - loaded lazily, so the web app never bundles ONNX Runtime
   
   The `Embedder` interface keeps a hosted model (e.g. OpenAI `text-embedding-3-small`) a one-file change.
4. **Incremental, idempotent job.** `npm run embed` embeds items with no vector, or a vector from a different `model`. Upsert on `item_id`. Sequential batches of 32, since the model is CPU-bound.
5. **Read paths:**
   - `similarItems(itemId)`: two queries. Fetch the target vector, then run a nearest-neighbour query on a constant (a correlated subquery would skip the index).
   - `nearestItems(vector)`: for free-text semantic search (used by spec 005).
   - `GET /api/items/:id/similar?limit=` returns 400 for a bad id or limit, 404 for an unknown item, and 409 when the item isn't embedded yet.
   - Page `/items/:id` lists similar trends with a similarity percentage. Each feed item links to it.

## Acceptance tests
- [x] Embeds pending items once; re-embeds everything when the model id changes (`db.test.ts`, PGlite + pgvector)
- [x] Nearest neighbours are ordered by cosine similarity and exclude the item itself
- [x] Item without an embedding → `null`; free-text vector → nearest item
- [x] Hashing embedder is deterministic and normalized (`embeddings.test.ts`)
- [x] **Real model:** 384-dim normalized vectors, and two paraphrases with few shared words score > 0.3 higher than an unrelated text. Runs with `RUN_MODEL_TESTS=1`; CI runs it with a cached model.
- [x] On real Postgres, `EXPLAIN` shows `Index Scan using item_embeddings_hnsw_idx`

## Results on live data (181 items)
- Embedding all 181 titles takes **1.4 s** on a laptop CPU after the one-time model download.
- Good neighbours for clear topics:
  - "1Password Security Incident" → "Defang Security Incident", "CIA system was breached…"
  - GTA VI port repos cluster at 0.53–0.64 similarity
- **Weak on jargon:** "AMD-specific fork of llama.cpp" gets unrelated neighbours (~0.3). MiniLM doesn't know that llama.cpp is LLM inference. Options: a stronger model (bge-small, or OpenAI `text-embedding-3-small` at 1536 dims, which needs a migration), or embedding the title plus the category from spec 002. A small eval like spec 002's (pairs that should or shouldn't be similar) should come before switching.

## Decisions
- **Separate table, not a column on `items`.** Different lifecycle (re-embedding on a model change), and the feed query never reads 1.5 KB vectors.
- **HNSW over IVFFlat.** No training step, so it works from the first row, with better recall at this size. Costs: slower builds and more memory, which is fine at thousands of rows.
- **Cosine distance** because the vectors are L2-normalized (cosine ≡ dot product ranking).
- **Tests use PGlite + `@electric-sql/pglite-pgvector`** with a deterministic hashing embedder, so the SQL is tested without a model download. The real model has its own test.
