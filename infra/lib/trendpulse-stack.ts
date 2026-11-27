import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CfnOutput, Duration, Stack, type StackProps } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cwActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { NodejsFunction, OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as sns from "aws-cdk-lib/aws-sns";
import * as subscriptions from "aws-cdk-lib/aws-sns-subscriptions";
import * as sqs from "aws-cdk-lib/aws-sqs";
import type { Construct } from "constructs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Sources are duplicated from src/db/schema.ts on purpose: infra must not import app code. A test keeps them in sync. */
export const SOURCES = ["hackernews", "github"] as const;

export interface TrendPulseStackProps extends StackProps {
    /** Secrets Manager secret (JSON) with DATABASE_URL and optional OPENAI_API_KEY / GITHUB_TOKEN. Created outside CDK. */
    appSecretName: string;
    /** Optional email for alarm notifications. */
    alarmEmail?: string;
    ingestSchedule?: events.Schedule;
    classifySchedule?: events.Schedule;
}

/**
 * Spec 004: scheduled ingestion on AWS.
 *
 *   EventBridge rules ──▶ SQS jobs queue ──▶ worker Lambda ──▶ Postgres
 *                              │ maxReceiveCount=3
 *                              ▼
 *                         DLQ ──▶ CloudWatch alarm ──▶ SNS (email)
 */
export class TrendPulseStack extends Stack {
    readonly queue: sqs.Queue;
    readonly deadLetterQueue: sqs.Queue;
    readonly worker: NodejsFunction;

    constructor(scope: Construct, id: string, props: TrendPulseStackProps) {
        super(scope, id, props);

        const workerTimeout = Duration.seconds(90);

        this.deadLetterQueue = new sqs.Queue(this, "JobsDlq", {
            retentionPeriod: Duration.days(14),
            enforceSSL: true,
        });

        this.queue = new sqs.Queue(this, "JobsQueue", {
            // AWS guidance: at least 6x the function timeout, so a message isn't redelivered while still being processed.
            visibilityTimeout: Duration.seconds(workerTimeout.toSeconds() * 6),
            retentionPeriod: Duration.days(1),
            deadLetterQueue: { queue: this.deadLetterQueue, maxReceiveCount: 3 },
            enforceSSL: true,
        });

        const appSecret = secretsmanager.Secret.fromSecretNameV2(this, "AppSecret", props.appSecretName);

        this.worker = new NodejsFunction(this, "Worker", {
            entry: join(REPO_ROOT, "src/lambda/worker.ts"),
            handler: "handler",
            projectRoot: REPO_ROOT,
            depsLockFilePath: join(REPO_ROOT, "package-lock.json"),
            runtime: lambda.Runtime.NODEJS_22_X,
            architecture: lambda.Architecture.ARM_64,
            memorySize: 512,
            timeout: workerTimeout,
            environment: {
                APP_SECRET_ARN: appSecret.secretArn,
                NODE_OPTIONS: "--enable-source-maps",
            },
            bundling: {
                format: OutputFormat.ESM,
                target: "node22",
                minify: true,
                sourceMap: true,
                // Provided by the Lambda Node.js 22 runtime.
                externalModules: ["@aws-sdk/*"],
                // ESM bundles of CommonJS deps need require().
                banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
            },
            logGroup: new logs.LogGroup(this, "WorkerLogs", { retention: logs.RetentionDays.ONE_MONTH }),
        });
        appSecret.grantRead(this.worker);

        this.worker.addEventSource(
            new SqsEventSource(this.queue, {
                batchSize: 1,
                reportBatchItemFailures: true,
                // Caps DB connections and upstream API pressure; the advisory lock handles same-source overlap.
                maxConcurrency: 2,
            })
        );

        // Schedules: one message per source, so a failing source is retried (and dead-lettered) on its own.
        const ingestRule = new events.Rule(this, "IngestSchedule", {
            schedule: props.ingestSchedule ?? events.Schedule.rate(Duration.hours(1)),
            description: "Enqueue one ingest job per source",
        });
        for (const source of SOURCES) {
            ingestRule.addTarget(
                new targets.SqsQueue(this.queue, { message: events.RuleTargetInput.fromObject({ type: "ingest", source }) })
            );
        }

        new events.Rule(this, "ClassifySchedule", {
            schedule: props.classifySchedule ?? events.Schedule.cron({ minute: "15" }),
            description: "Enqueue a classify job for newly ingested items",
            targets: [
                new targets.SqsQueue(this.queue, { message: events.RuleTargetInput.fromObject({ type: "classify", limit: 200 }) }),
            ],
        });

        // Alarms
        const alarmTopic = new sns.Topic(this, "Alarms");
        if (props.alarmEmail) alarmTopic.addSubscription(new subscriptions.EmailSubscription(props.alarmEmail));
        const notify = new cwActions.SnsAction(alarmTopic);

        const dlqAlarm = new cloudwatch.Alarm(this, "DlqNotEmpty", {
            alarmDescription: "Jobs failed 3 times and were dead-lettered. Inspect, fix, then redrive.",
            metric: this.deadLetterQueue.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5), statistic: "Maximum" }),
            threshold: 1,
            evaluationPeriods: 1,
            comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
            treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        });
        dlqAlarm.addAlarmAction(notify);

        // From the EMF metrics the worker logs: share of upstream records that failed validation.
        for (const source of SOURCES) {
            const metric = (name: string) =>
                new cloudwatch.Metric({
                    namespace: "TrendPulse",
                    metricName: name,
                    dimensionsMap: { Source: source },
                    statistic: "Sum",
                    period: Duration.hours(3),
                });
            const ratio = new cloudwatch.MathExpression({
                expression: "IF(fetched + skipped > 0, skipped / (fetched + skipped), 0)",
                usingMetrics: { fetched: metric("Fetched"), skipped: metric("Skipped") },
                period: Duration.hours(3),
                label: `${source} skipped ratio`,
            });
            new cloudwatch.Alarm(this, `SkippedRatio-${source}`, {
                alarmDescription: `More than 20% of ${source} records failed validation: the upstream API probably changed.`,
                metric: ratio,
                threshold: 0.2,
                evaluationPeriods: 1,
                comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
                treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
            }).addAlarmAction(notify);
        }

        new CfnOutput(this, "JobsQueueUrl", { value: this.queue.queueUrl });
        new CfnOutput(this, "DeadLetterQueueUrl", { value: this.deadLetterQueue.queueUrl });
    }
}
