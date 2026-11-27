/**
 * Next.js instrumentation hook: runs once per server process. Next.js emits its own spans
 * (requests, rendering, route handlers) through @opentelemetry/api once a provider is registered,
 * and our manual spans (DB-backed repository calls, fetchJson, classifier) nest under them.
 */
export async function register() {
    if (process.env.NEXT_RUNTIME === "nodejs") {
        const { startTelemetry } = await import("./telemetry/node");
        startTelemetry("trendpulse-web");
    }
}
