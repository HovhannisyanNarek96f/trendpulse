import { z } from "zod";

import { SOURCES } from "../db/schema";

/** Messages on the jobs queue (spec 004). EventBridge schedules put them; the worker Lambda consumes them. */
export const jobMessageSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("ingest"), source: z.enum(SOURCES) }),
    z.object({ type: z.literal("classify"), limit: z.number().int().min(1).max(1000).default(200) }),
]);
export type JobMessage = z.infer<typeof jobMessageSchema>;
