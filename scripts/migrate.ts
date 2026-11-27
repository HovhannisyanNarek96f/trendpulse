import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

async function main() {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");

    // Single connection: migrations should not run in parallel.
    const sql = postgres(url, { max: 1, onnotice: () => {} });
    try {
        await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
        console.log("[migrate] done");
    } finally {
        await sql.end({ timeout: 5 });
    }
}

main().catch(error => {
    console.error("[migrate] failed:", error);
    process.exit(1);
});
