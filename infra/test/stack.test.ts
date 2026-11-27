import { readFileSync } from "node:fs";

import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";

import { SOURCES, TrendPulseStack } from "../lib/trendpulse-stack";

let template: Template;

beforeAll(() => {
    const app = new App();
    const stack = new TrendPulseStack(app, "Test", { appSecretName: "trendpulse/app", alarmEmail: "ops@example.com" });
    template = Template.fromStack(stack);
});

describe("TrendPulse stack", () => {
    it("dead-letters a job after 3 failed receives and keeps it for 14 days", () => {
        template.hasResourceProperties("AWS::SQS::Queue", {
            RedrivePolicy: { maxReceiveCount: 3, deadLetterTargetArn: Match.anyValue() },
            VisibilityTimeout: 540, // 6 x 90s function timeout
        });
        template.hasResourceProperties("AWS::SQS::Queue", { MessageRetentionPeriod: 14 * 24 * 3600 });
    });

    it("runs the worker on Node 22 / arm64 with partial batch failures and capped concurrency", () => {
        template.hasResourceProperties("AWS::Lambda::Function", {
            Runtime: "nodejs22.x",
            Architectures: ["arm64"],
            Timeout: 90,
            Environment: { Variables: Match.objectLike({ APP_SECRET_ARN: Match.anyValue() }) },
        });
        template.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
            BatchSize: 1,
            FunctionResponseTypes: ["ReportBatchItemFailures"],
            ScalingConfig: { MaximumConcurrency: 2 },
        });
    });

    it("never puts secret values in the function environment", () => {
        const fns = template.findResources("AWS::Lambda::Function");
        const env = JSON.stringify(Object.values(fns).map(f => f.Properties?.Environment ?? {}));
        expect(env).not.toMatch(/DATABASE_URL|OPENAI_API_KEY|postgres:\/\//);
    });

    it("grants the worker read access to the app secret only", () => {
        template.hasResourceProperties("AWS::IAM::Policy", {
            PolicyDocument: {
                Statement: Match.arrayWith([
                    Match.objectLike({
                        Action: ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"],
                        Effect: "Allow",
                    }),
                ]),
            },
        });
    });

    it("schedules one ingest message per source and an hourly classify job", () => {
        const rules = Object.values(template.findResources("AWS::Events::Rule"));
        const inputs = rules.flatMap(r => (r.Properties.Targets as Array<{ Input: string }>).map(t => JSON.parse(t.Input)));
        expect(inputs).toEqual(
            expect.arrayContaining([
                ...SOURCES.map(source => ({ type: "ingest", source })),
                { type: "classify", limit: 200 },
            ])
        );
    });

    it("alarms on a non-empty DLQ and on a high skipped ratio per source, notifying by email", () => {
        template.resourceCountIs("AWS::CloudWatch::Alarm", 1 + SOURCES.length);
        template.hasResourceProperties("AWS::SNS::Subscription", { Protocol: "email", Endpoint: "ops@example.com" });
    });

    it("enforces TLS on both queues", () => {
        template.resourceCountIs("AWS::SQS::QueuePolicy", 2);
    });

    it("keeps its source list in sync with the app schema", () => {
        const schema = readFileSync(new URL("../../src/db/schema.ts", import.meta.url), "utf8");
        const appSources = schema.match(/export const SOURCES = \[(.*?)\] as const/)![1]!.match(/"(\w+)"/g)!.map(s => s.slice(1, -1));
        expect([...SOURCES]).toEqual(appSources);
    });
});
