import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

/**
 * Creates the database in `url` if it doesn't exist, then applies migrations.
 * For throwaway databases (E2E, failure drills), never for production.
 */
export async function ensureDatabase(url: string): Promise<void> {
    const target = new URL(url);
    const name = target.pathname.slice(1);
    if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`Unsafe database name: ${name}`);

    const adminUrl = new URL(target);
    adminUrl.pathname = "/postgres";
    const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} });
    try {
        const [exists] = await admin`select 1 from pg_database where datname = ${name}`;
        if (!exists) await admin.unsafe(`create database ${name}`);
    } finally {
        await admin.end();
    }

    const sql = postgres(url, { max: 1, onnotice: () => {} });
    try {
        await migrate(drizzle(sql), { migrationsFolder: "drizzle" });
    } finally {
        await sql.end();
    }
}
