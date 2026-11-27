import type { SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { z } from "zod";

import type { Db } from "../db/client";
import * as schema from "../db/schema";
import { handleJob, type JobDeps } from "../jobs/handle";
import { jobMessageSchema } from "../jobs/messages";
import { emfLine } from "./metrics";

type Deps = Omit<JobDeps, "log"> & { write?: (line: string) => void };

/**
 * SQS consumer (spec 004). batchSize is 1 in the stack, but the handler supports partial batch
 * failures (ReportBatchItemFailures) so only failed messages are retried, and after
 * maxReceiveCount they move to the DLQ.
 *
 * - Malformed message → failure (retried, then DLQ) so it's visible, never silently dropped.
 * - RetryableJobError or any unexpected error → failure.
 * - The job layer is idempotent (natural-key upserts + advisory lock), which SQS's at-least-once
 *   delivery requires.
 */
export function createSqsHandler(getDeps: () => Promise<Deps>) {
    return async (event: SQSEvent): Promise<SQSBatchResponse> => {
        const deps = await getDeps();
        const write = deps.write ?? ((line: string) => console.log(line));
        const log = (entry: Record<string, unknown>) => write(JSON.stringify(entry));
        const failures: SQSBatchResponse["batchItemFailures"] = [];

        for (const record of event.Records) {
            const ok = await processRecord(record, { ...deps, log }, write);
            if (!ok) failures.push({ itemIdentifier: record.messageId });
        }
        return { batchItemFailures: failures };
    };
}

async function processRecord(record: SQSRecord, deps: JobDeps, write: (line: string) => void): Promise<boolean> {
    const receiveCount = Number(record.attributes.ApproximateReceiveCount);
    let body: unknown;
    try {
        body = JSON.parse(record.body);
    } catch {
        deps.log!({ event: "invalid_message", messageId: record.messageId, reason: "not JSON", receiveCount });
        return false;
    }

    const message = jobMessageSchema.safeParse(body);
    if (!message.success) {
        deps.log!({ event: "invalid_message", messageId: record.messageId, reason: z.prettifyError(message.error), receiveCount });
        return false;
    }

    try {
        const result = await handleJob(message.data, deps);
        if (message.data.type === "ingest") {
            write(
                emfLine(
                    { Source: message.data.source },
                    {
                        Fetched: Number(result.fetched ?? 0),
                        Upserted: Number(result.upserted ?? 0),
                        Skipped: Number(result.skipped ?? 0),
                        Locked: result.status === "locked" ? 1 : 0,
                    }
                )
            );
        }
        return true;
    } catch (error) {
        deps.log!({
            event: "job_failed",
            messageId: record.messageId,
            job: message.data,
            receiveCount,
            error: error instanceof Error ? error.message : String(error),
        });
        if (message.data.type === "ingest") {
            write(emfLine({ Source: message.data.source }, { Failed: 1 }));
        }
        return false;
    }
}

/**
 * Production dependencies, created once per Lambda container and reused by warm invocations.
 * Secrets come from one Secrets Manager JSON secret (DATABASE_URL, optional OPENAI_API_KEY,
 * GITHUB_TOKEN), read at cold start. They are never put in plain-text Lambda environment variables.
 */
let production: Promise<Deps> | undefined;

async function loadSecretValues(): Promise<Record<string, string | undefined>> {
    const secretId = process.env.APP_SECRET_ARN;
    if (!secretId) {
        // Local invocation (smoke test of the bundle, sam local): plain environment.
        if (process.env.DATABASE_URL) return {};
        throw new Error("APP_SECRET_ARN is not set");
    }
    const { SecretsManagerClient, GetSecretValueCommand } = await import("@aws-sdk/client-secrets-manager");
    const secret = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: secretId }));
    return JSON.parse(secret.SecretString ?? "{}") as Record<string, string | undefined>;
}

async function loadProductionDeps(): Promise<Deps> {
    const values = { DATABASE_URL: process.env.DATABASE_URL, ...(await loadSecretValues()) };
    if (!values.DATABASE_URL) throw new Error("Secret is missing DATABASE_URL");

    // One connection per container: Lambda runs one invocation per container at a time.
    const sql = postgres(values.DATABASE_URL, { max: 1, idle_timeout: 60, onnotice: () => {} });
    return { db: drizzle(sql, { schema }) as unknown as Db, env: { ...process.env, ...values } };
}

export const handler = createSqsHandler(() => {
    production ??= loadProductionDeps().catch(error => {
        production = undefined; // don't cache a failed cold start
        throw error;
    });
    return production;
});
