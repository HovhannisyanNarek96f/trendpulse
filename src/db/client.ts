import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

/**
 * Driver-agnostic database type. Production uses postgres-js; tests use PGlite
 * (real Postgres compiled to WASM). Both satisfy this interface.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

let cached: { db: Db; close: () => Promise<void> } | undefined;

export function getDb(): Db {
    return connect().db;
}

export function connect(): { db: Db; close: () => Promise<void> } {
    if (cached) return cached;

    const url = process.env.DATABASE_URL;
    if (!url) {
        throw new Error("DATABASE_URL is not set. Copy .env.example to .env and start Postgres (docker compose up -d).");
    }

    // onnotice: Postgres NOTICEs would otherwise go to stdout, which breaks stdio protocols (MCP).
    const sql = postgres(url, { max: 5, onnotice: () => {} });
    cached = {
        db: drizzle(sql, { schema }) as unknown as Db,
        close: async () => {
            await sql.end({ timeout: 5 });
            cached = undefined;
        },
    };
    return cached;
}

/**
 * Rows from db.execute(): postgres-js returns an array, PGlite returns { rows }.
 * Keeps raw-SQL helpers driver-agnostic like the Db type.
 */
export function rowsOf<T>(result: unknown): T[] {
    if (Array.isArray(result)) return result as T[];
    return ((result as { rows?: T[] }).rows ?? []) as T[];
}
