import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getDb } from "../../../../../db/client";
import { getItem, similarItems } from "../../../../../items/similar";

export const dynamic = "force-dynamic";

const paramsSchema = z.object({ id: z.coerce.number().int().positive() });
const querySchema = z.object({ limit: z.coerce.number().int().min(1).max(50).default(5) });

// GET /api/items/:id/similar?limit=5
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const parsedParams = paramsSchema.safeParse(await params);
    const parsedQuery = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsedParams.success || !parsedQuery.success) {
        return NextResponse.json({ error: "Invalid id or limit" }, { status: 400 });
    }

    const db = getDb();
    const item = await getItem(db, parsedParams.data.id);
    if (!item) return NextResponse.json({ error: "Item not found" }, { status: 404 });

    const similar = await similarItems(db, item.id, { limit: parsedQuery.data.limit });
    if (!similar) return NextResponse.json({ error: "Item has no embedding yet; run npm run embed" }, { status: 409 });
    return NextResponse.json({ item, similar });
}
