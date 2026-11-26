import type { Source } from "../db/schema";
import type { RetryOptions } from "../lib/http";

/** The shape every source adapter produces, independent of the upstream API. */
export interface NormalizedItem {
    source: Source;
    externalId: string;
    title: string;
    url: string;
    author: string | null;
    score: number;
    publishedAt: Date;
}

export interface FetchContext {
    now: Date;
    http?: RetryOptions;
    env?: Record<string, string | undefined>;
}

export type SourceFetcher = (ctx: FetchContext) => Promise<NormalizedItem[]>;
