/**
 * CloudWatch Embedded Metric Format: a structured log line that CloudWatch turns into metrics,
 * with no API calls or SDK (https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch_Embedded_Metric_Format_Specification.html).
 */
export const METRICS_NAMESPACE = "TrendPulse";

export function emfLine(
    dimensions: Record<string, string>,
    metrics: Record<string, number>,
    timestamp = Date.now()
): string {
    return JSON.stringify({
        _aws: {
            Timestamp: timestamp,
            CloudWatchMetrics: [
                {
                    Namespace: METRICS_NAMESPACE,
                    Dimensions: [Object.keys(dimensions)],
                    Metrics: Object.keys(metrics).map(Name => ({ Name, Unit: "Count" })),
                },
            ],
        },
        ...dimensions,
        ...metrics,
    });
}
