import { SpanStatusCode, trace, type Attributes, type Span } from "@opentelemetry/api";

/**
 * Manual spans on the hot paths. @opentelemetry/api is a no-op until a provider is registered
 * (src/telemetry/node.ts), so this costs nothing when tracing is off and needs no test setup.
 */
const tracer = trace.getTracer("trendpulse");

export async function withSpan<T>(name: string, attributes: Attributes, fn: (span: Span) => Promise<T>): Promise<T> {
    return tracer.startActiveSpan(name, { attributes }, async span => {
        try {
            return await fn(span);
        } catch (error) {
            span.recordException(error instanceof Error ? error : new Error(String(error)));
            span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
            throw error;
        } finally {
            span.end();
        }
    });
}
