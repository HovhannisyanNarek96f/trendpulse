import type { Source } from "../db/schema";
import { fetchGithub } from "./github";
import { fetchHackerNews } from "./hackernews";
import type { SourceFetcher } from "./types";

export const fetchers: Record<Source, SourceFetcher> = {
    hackernews: fetchHackerNews,
    github: fetchGithub,
};
