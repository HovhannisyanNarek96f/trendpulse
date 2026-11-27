import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

import type { Db } from "../../src/db/client";
import * as schema from "../../src/db/schema";

/** Real Postgres (PGlite, in-process WASM, with pgvector) migrated with the real migrations. */
export async function createTestDb(): Promise<{ client: PGlite; db: Db; reset: () => Promise<void> }> {
    const client = new PGlite({ extensions: { vector } });
    const db = drizzle(client, { schema }) as unknown as Db;
    await migrate(drizzle(client), { migrationsFolder: "drizzle" });
    return {
        client,
        db,
        reset: () => client.exec("TRUNCATE items, ingest_runs, item_classifications, item_embeddings RESTART IDENTITY CASCADE").then(() => {}),
    };
}
