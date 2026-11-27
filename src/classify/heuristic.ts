import type { Category } from "../db/schema";
import type { Classification, Classifier, ClassifyInput } from "./types";

/**
 * Keyword baseline. Needs no API key, so CI can always exercise the eval harness,
 * and it gives the LLM a number to beat. Rules are checked in order (see TIE_BREAK_RULES).
 */
const RULES: Array<[Category, RegExp]> = [
    ["security", /\b(security|vulnerab\w*|cves?|exploit\w*|breach\w*|malware|ransomware|attacks?|pre-auth|remote root|phishing|privacy|data brokers?|subdomains?|xss|sql injection|ioc)\b/i],
    ["gaming", /\b(games?|gaming|gta|xbox|steam|playstation|switch 2|nintendo|emulat\w*|recompil\w*|mods?|unity|unreal|stardew|achievements?|trainers?)\b/i],
    ["ai", /\b(ai|llms?|gpt[\w.-]*|openai|anthropic|claude|gemini|qwen[\w.-]*|llama[\w.]*|mcp|agents?|agentic|transformers?|lora|inference|machine learning|neural|models?|codex|deepseek|openrouter|torch\w*|cuda)\b/i],
    ["science", /\b(math\w*|theorem|conjecture|proof|lean|riemann|algorithm for|physics|quantum|gravity|biology|protein|immune|disease|heart|stroke|study|medicine|factori[sz]ation|π|pi digits|\[pdf\])\b/i],
    ["hardware", /\b(chips?|cpu|gpu|nvidia|amd|intel|qualcomm|hard drives?|ssd|battery|charging|haptic|trackpad|devices?|electronics)\b/i],
    ["infrastructure", /\b(postgres\w*|database|kernel|linux|xnu|cloud\w*|outage|degraded|data cent(er|re)s?|chiller|servers?|self-host\w*|kubernetes|aws|dns)\b/i],
    ["devtools", /\b(rust|c\+\+|python|javascript|typescript|clojure|vim|lua|font|compiler|library|framework|scripting language|sdk|api|code|web applications?)\b/i],
    ["software", /\b(app|desktop|windows|client|gui|converter|manager|customizer|notes|youtube|ffmpeg|nextcloud)\b/i],
    ["business", /\b(company|companies|culture|ipo|stock|layoffs?|hiring|sponsorship|jury|lawsuit|court|fraud|convicts?|market)\b/i],
];

export const HEURISTIC_VERSION = "v1";

export function createHeuristicClassifier(): Classifier {
    return {
        id: `heuristic:${HEURISTIC_VERSION}`,
        async classify({ title }: ClassifyInput): Promise<Classification> {
            for (const [category, pattern] of RULES) {
                if (pattern.test(title)) return { category, confidence: 0.5 };
            }
            return { category: "other", confidence: 0.3 };
        },
    };
}
