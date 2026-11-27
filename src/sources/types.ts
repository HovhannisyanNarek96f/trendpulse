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

/** What an adapter returns: valid items, plus how many upstream records failed validation. */
export interface FetchResult {
    items: NormalizedItem[];
    skipped: number;
}

export type SourceFetcher = (ctx: FetchContext) => Promise<FetchResult>;
