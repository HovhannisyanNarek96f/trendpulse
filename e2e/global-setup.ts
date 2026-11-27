import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import type { Db } from "../src/db/client";
import { ensureDatabase } from "../src/db/ensure";
import * as schema from "../src/db/schema";
import { createHashingEmbedder } from "../src/embeddings/hashing";
import { embedPending } from "../src/embeddings/run";
import { upsertItems } from "../src/items/repository";
import { E2E_DATABASE_URL } from "./env";
import { SEED } from "./seed";

/** Creates (if needed), migrates and seeds the E2E database with deterministic data. */
export default async function globalSetup() {
    await ensureDatabase(E2E_DATABASE_URL);

    const sql = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
    try {
        const db = drizzle(sql, { schema }) as unknown as Db;
        await sql`truncate items, ingest_runs, item_classifications, item_embeddings restart identity cascade`;

        await upsertItems(db, SEED.map(({ category: _category, ...item }) => item));
        const rows = await db.select({ id: schema.items.id, externalId: schema.items.externalId, source: schema.items.source }).from(schema.items);
        const byKey = new Map(SEED.map(s => [`${s.source}:${s.externalId}`, s.category]));
        await db.insert(schema.itemClassifications).values(
            rows.map(r => ({ itemId: r.id, category: byKey.get(`${r.source}:${r.externalId}`)!, confidence: 1, classifier: "e2e:seed" }))
        );
        await embedPending(db, createHashingEmbedder());
    } finally {
        await sql.end();
    }
}
