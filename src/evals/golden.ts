import { readFileSync } from "node:fs";

import { z } from "zod";

import { CATEGORIES, SOURCES } from "../db/schema";

export const goldenItemSchema = z.object({
    id: z.string().regex(/^(hackernews|github):\S+$/),
    source: z.enum(SOURCES),
    title: z.string().min(1),
    label: z.enum(CATEGORIES),
});
export type GoldenItem = z.infer<typeof goldenItemSchema>;

export function loadGoldenSet(path: string): GoldenItem[] {
    return readFileSync(path, "utf8")
        .split("\n")
        .filter(line => line.trim())
        .map((line, i) => {
            const parsed = goldenItemSchema.safeParse(JSON.parse(line));
            if (!parsed.success) throw new Error(`${path}:${i + 1}: ${parsed.error.message}`);
            return parsed.data;
        });
}
