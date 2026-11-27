import { desc, eq, isNull, ne, or, sql } from "drizzle-orm";

import type { Db } from "../db/client";
import { itemClassifications, items } from "../db/schema";
import { mapWithConcurrency } from "../lib/concurrency";
import { withSpan } from "../telemetry/tracing";
import type { Classifier } from "./types";

export interface ClassifyRunResult {
    pending: number;
    classified: number;
    failed: number;
    inputTokens: number;
    outputTokens: number;
    firstError?: string;
}

/**
 * Classifies items that have no classification, or one produced by a different classifier id.
 * Idempotent (upsert on item_id) and incremental, so it is safe to run on a schedule.
 */
export function classifyPending(
    db: Db,
    classifier: Classifier,
    options: { limit?: number; concurrency?: number } = {}
): Promise<ClassifyRunResult> {
    return withSpan("classify.pending", { "trendpulse.classifier": classifier.id }, async span => {
        const result = await classifyPendingInner(db, classifier, options);
        span.setAttributes({
            "trendpulse.classify.pending": result.pending,
            "trendpulse.classify.classified": result.classified,
            "trendpulse.classify.failed": result.failed,
        });
        return result;
    });
}

async function classifyPendingInner(
    db: Db,
    classifier: Classifier,
    { limit = 200, concurrency = 4 }: { limit?: number; concurrency?: number }
): Promise<ClassifyRunResult> {
    const pending = await db
        .select({ id: items.id, title: items.title, source: items.source })
        .from(items)
        .leftJoin(itemClassifications, eq(itemClassifications.itemId, items.id))
        .where(or(isNull(itemClassifications.itemId), ne(itemClassifications.classifier, classifier.id)))
        .orderBy(desc(items.publishedAt), desc(items.id))
        .limit(limit);

    const results = await mapWithConcurrency(pending, concurrency, async item => {
        const result = await classifier.classify({ title: item.title, source: item.source });
        const values = {
            itemId: item.id,
            category: result.category,
            confidence: result.confidence,
            classifier: classifier.id,
            inputTokens: result.usage?.inputTokens ?? null,
            outputTokens: result.usage?.outputTokens ?? null,
        };
        await db
            .insert(itemClassifications)
            .values(values)
            .onConflictDoUpdate({
                target: itemClassifications.itemId,
                set: { ...values, classifiedAt: sql`now()` },
            });
        return result;
    });

    const summary: ClassifyRunResult = { pending: pending.length, classified: 0, failed: 0, inputTokens: 0, outputTokens: 0 };
    for (const r of results) {
        if (r.ok) {
            summary.classified++;
            summary.inputTokens += r.value.usage?.inputTokens ?? 0;
            summary.outputTokens += r.value.usage?.outputTokens ?? 0;
        } else {
            summary.failed++;
            summary.firstError ??= r.error instanceof Error ? r.error.message : String(r.error);
        }
    }
    return summary;
}
