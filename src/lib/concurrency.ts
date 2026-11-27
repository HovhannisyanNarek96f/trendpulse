/**
 * Maps over items with at most `limit` promises in flight, preserving order.
 * Errors are returned per item (never thrown), so one failure doesn't drop the rest.
 */
export async function mapWithConcurrency<T, R>(
    items: readonly T[],
    limit: number,
    fn: (item: T, index: number) => Promise<R>
): Promise<Array<{ ok: true; value: R } | { ok: false; error: unknown }>> {
    const results = new Array<{ ok: true; value: R } | { ok: false; error: unknown }>(items.length);
    let next = 0;

    async function worker() {
        while (next < items.length) {
            const index = next++;
            try {
                results[index] = { ok: true, value: await fn(items[index]!, index) };
            } catch (error) {
                results[index] = { ok: false, error };
            }
        }
    }

    await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
    return results;
}
