# Evals

`golden.jsonl` holds 100 real items (Hacker News + GitHub, ingested 26–27 Nov 2026), each with one `label` from `CATEGORIES`. It's the quality gate for the classifier (spec 002).

```bash
npm run eval -- --classifier heuristic --min-macro-precision 0.80
npm run eval -- --classifier openai --model gpt-4.1-mini --model gpt-5-mini --report evals/reports/openai.md
```

## Labelling rules
- Category definitions and tie-break rules: [`src/classify/categories.ts`](../src/classify/categories.ts). The prompt uses the same text.
- One label per item, by the **main subject** of the title, not by a keyword.
- Ambiguous items were **left out** rather than forced into a category, e.g.:
  - "AI made self-hosting fun again" (ai or infrastructure?)
  - "Rumors swirling that labs might have cracked Factoring in P"
  - repos with no description

## Known limitations (read before quoting numbers)
1. **Labels were drafted by an AI agent (Claude Code) and need a human review.** Each label is one person's (or model's) judgment. Disagreements are expected, especially between `ai`/`devtools` and `software`/`gaming`.
2. **The heuristic baseline leaks.** Its keyword rules were written while looking at these items, so its **86% macro precision is optimistic**. On the 181 live items it puts 29% into `other`, against 14% in the gold set. Use it as a regression check for the eval harness, not as a real quality estimate.
3. **Small and skewed sample.** 100 items from two days: `business` has 3 items and `hardware` 4, so a single mistake moves their precision by 25–33 points. Report per-class support next to every number.
4. **Distribution drift.** That week's GitHub was dominated by GTA VI recompilation repos (`gaming`). Add a fresh holdout every few weeks and keep it separate from anything used to tune prompts or rules.

## Reports
`reports/` holds committed reports, so changes in quality show up in code review. Regenerate with `--report`.
