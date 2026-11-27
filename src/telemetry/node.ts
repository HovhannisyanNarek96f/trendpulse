import { context, diag, DiagConsoleLogger, DiagLogLevel, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from "@opentelemetry/semantic-conventions";

/**
 * Starts tracing when OTEL_EXPORTER_OTLP_ENDPOINT is set (e.g. http://localhost:4318 for the
 * Jaeger container in docker-compose). Otherwise does nothing: no exporter, no overhead.
 * Returns a shutdown function that flushes pending spans (call it before a CLI exits).
 */
export function startTelemetry(serviceName: string, env: Record<string, string | undefined> = process.env): () => Promise<void> {
    if (!env.OTEL_EXPORTER_OTLP_ENDPOINT) return async () => {};

    if (env.OTEL_DEBUG) diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.INFO);

    const provider = new TracerProvider({
        resource: resourceFromAttributes({
            [ATTR_SERVICE_NAME]: env.OTEL_SERVICE_NAME ?? serviceName,
            [ATTR_SERVICE_VERSION]: env.npm_package_version ?? "dev",
        }),
        // The exporter reads OTEL_EXPORTER_OTLP_ENDPOINT / _HEADERS itself and posts to <endpoint>/v1/traces.
        spanProcessors: [new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })],
    });

    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    trace.setGlobalTracerProvider(provider);

    return () => provider.shutdown();
}
