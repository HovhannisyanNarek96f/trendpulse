import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getDb } from "../../../db/client";
import { decodeCursor, listItems, listQuerySchema } from "../../../items/repository";

export const dynamic = "force-dynamic";

// GET /api/items?source=github&category=ai&limit=20&cursor=<opaque>
export async function GET(request: NextRequest) {
    const parsed = listQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
        return NextResponse.json({ error: "Invalid query", details: z.flattenError(parsed.error) }, { status: 400 });
    }

    const { source, category, cursor, limit } = parsed.data;
    const decoded = cursor ? decodeCursor(cursor) : null;
    if (cursor && !decoded) {
        return NextResponse.json({ error: "Invalid cursor" }, { status: 400 });
    }

    const page = await listItems(getDb(), { source, category, cursor: decoded, limit });
    return NextResponse.json(page);
}
