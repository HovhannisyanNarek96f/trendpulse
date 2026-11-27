# Eval report (100 items, 2026-11-27)

| classifier | accuracy | macro P | macro R | macro F1 | errors | p50 ms | p95 ms | tokens in/out |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| heuristic:v1 | 86.0% | 86.2% | 87.6% | 85.8% | 0 | 0 | 0 | 0/0 |

## heuristic:v1

Items: 100 · errors: 0 · accuracy **86.0%** · macro precision **86.2%** · macro recall 87.6% · macro F1 85.8%
Latency p50 0 ms · p95 0 ms · tokens in/out 0/0

| category | precision | recall | F1 | support | predicted |
|---|---:|---:|---:|---:|---:|
| ai | 95.5% | 84.0% | 89.4% | 25 | 22 |
| devtools | 83.3% | 62.5% | 71.4% | 8 | 6 |
| software | 100.0% | 70.0% | 82.4% | 10 | 7 |
| security | 90.0% | 81.8% | 85.7% | 11 | 10 |
| infrastructure | 100.0% | 100.0% | 100.0% | 6 | 6 |
| hardware | 80.0% | 100.0% | 88.9% | 4 | 5 |
| science | 87.5% | 77.8% | 82.4% | 9 | 8 |
| gaming | 76.9% | 100.0% | 87.0% | 10 | 13 |
| business | 75.0% | 100.0% | 85.7% | 3 | 4 |
| other | 73.7% | 100.0% | 84.8% | 14 | 19 |

Confusion matrix (rows = gold, columns = predicted):

| gold \ pred | ai | devtools | software | security | infrastructure | hardware | science | gaming | business | other |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ai | 21 | · | · | · | · | · | · | 3 | · | 1 |
| devtools | · | 5 | · | · | · | 1 | 1 | · | · | 1 |
| software | 1 | 1 | 7 | · | · | · | · | · | · | 1 |
| security | · | · | · | 9 | · | · | · | · | 1 | 1 |
| infrastructure | · | · | · | · | 6 | · | · | · | · | · |
| hardware | · | · | · | · | · | 4 | · | · | · | · |
| science | · | · | · | 1 | · | · | 7 | · | · | 1 |
| gaming | · | · | · | · | · | · | · | 10 | · | · |
| business | · | · | · | · | · | · | · | · | 3 | · |
| other | · | · | · | · | · | · | · | · | · | 14 |

Mistakes (14):

- `software` → `other`: GGBondLab/OpenHC: 兼容 HICAR 安卓车机接收端
- `ai` → `gaming`: xikhar/papercraft: Agent skill to build games, interactive scenes, web pages and animations in a handcrafted pop-up papercraft style
- `software` → `ai`: qianyiai/KuroCat: KuroCat — Free open-source 3D/2D desktop typing cat & AI coding companion (Bongo Cat alternative · Tauri v2 + Rust + MCP · Claude/Codex/DeepSeek/OBS · Win/Mac/Linux/Android)｜开源3D桌面打…
- `software` → `devtools`: Avaneesh-Inamdar/Stream-Tube-Desktop: Native YouTube client for Windows in Rust, with SponsorBlock, DeArrow and Return YouTube Dislike built in
- `ai` → `gaming`: alesha-pro/llm.asm: Qwen3-0.6B inference (12 KB), bare-metal bootable OS (22 KB), and from-scratch Mini-GPT trainer with live Braille TUI (32 KB) in 100% pure x86-64 NASM assembly. Zero C, zero libc,…
- `ai` → `gaming`: nexu-io/opengame: The Super Game Agent — the Unity & Unreal for AI agents, with 100+ viral games to remix. Turn 20+ coding agents (Claude Code, Codex, DeepSeek, etc.) into a full-stack AI game studio…
- `ai` → `other`: Ternary Bonsai 2.5 27B
- `science` → `security`: Heart attack and stroke risk detectable decades in advance
- `science` → `other`: The matrix multiplication exponent is nine fourths [pdf]
- `devtools` → `science`: I checked Clojure's core with Lean and found unreported bugs
- `devtools` → `other`: In C++, = default and {} are not the same constructor
- `devtools` → `hardware`: Intel One Mono font (2023)
- `security` → `business`: CTO of 'RansomwareHelp' indicted for wire fraud
- `security` → `other`: Show HN: Fuck_data_brokers.py
