import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { getDb } from "../../../db/client";

export const dynamic = "force-dynamic";

/** Liveness + readiness for load balancers and container platforms: 200 only if Postgres answers. */
export async function GET() {
    const started = Date.now();
    try {
        await getDb().execute(sql`select 1`);
        return NextResponse.json({ status: "ok", db: "ok", latencyMs: Date.now() - started });
    } catch {
        // Don't leak connection details; the server log has them.
        return NextResponse.json({ status: "error", db: "unavailable" }, { status: 503 });
    }
}
