export interface Embedder {
    /** Stored with each vector, e.g. "local:Xenova/all-MiniLM-L6-v2". Changing it re-embeds items. */
    readonly id: string;
    readonly dimensions: number;
    /** Returns one L2-normalized vector per input text, in order. */
    embed(texts: string[]): Promise<number[][]>;
}
