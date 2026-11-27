import type { Category } from "../db/schema";

/**
 * One rubric for humans (evals/README.md) and the model (the prompt).
 * Order matters for the tie-break rules below.
 */
export const CATEGORY_DEFINITIONS: Record<Category, string> = {
    ai: "AI/ML models, LLMs, AI agents and agent skills, AI products, AI research, and news about AI labs (OpenAI, Anthropic, Google DeepMind...)",
    devtools: "Programming languages, libraries, frameworks, editors, compilers, developer tooling and coding practice (when AI is not the main subject)",
    software: "End-user applications and desktop/mobile utilities (media converters, note apps, clients, customizers)",
    security: "Vulnerabilities, CVEs, breaches, security incidents, malware, cybercrime, privacy and surveillance",
    infrastructure: "Cloud, servers, operating systems and kernels, databases, networking, data centers, self-hosting, outages",
    hardware: "Chips, CPUs/GPUs, devices, electronics, storage, batteries, physical computing",
    science: "Mathematics, physics, biology, medicine, health research and other academic science (when AI is not the main subject)",
    gaming: "Video games, game emulation and recompilation, mods, game launchers and game tooling",
    business: "Companies, markets, layoffs, hiring, workplace, lawsuits and court cases, regulation of industries",
    other: "Everything else: culture, history, personal essays, obituaries, lifestyle, community posts",
};

export const TIE_BREAK_RULES = [
    "Security wins when the item is about an incident, vulnerability or attack, even if it involves AI.",
    "AI wins over devtools, science and business when AI is the main subject.",
    "Gaming wins for game emulation, ports and mods, even when the work is low-level.",
    "Use other when nothing fits well; do not stretch a category.",
];
