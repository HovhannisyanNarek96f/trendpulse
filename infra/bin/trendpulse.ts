import { App } from "aws-cdk-lib";

import { TrendPulseStack } from "../lib/trendpulse-stack";

const app = new App();

new TrendPulseStack(app, "TrendPulse", {
    env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },
    appSecretName: app.node.tryGetContext("appSecretName") ?? "trendpulse/app",
    alarmEmail: app.node.tryGetContext("alarmEmail") || undefined,
});
