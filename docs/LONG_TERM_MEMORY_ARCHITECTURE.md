# YourOS Vectorless Long-Term Memory, Anti-Context-Rot & Metamorphic OS Architecture

> **Engineering Blueprint & Live Spec** — A 100% Vectorless-First Reasoning-Retrieval Architecture grounded in empirical context-rot benchmarks, production agent postmortems, lifelogging pipelines, and proactive RecSys research, built directly into YourOS (`data/console.db`, `data/memory.db`, `dashboard/server/ingest.ts`, `dashboard/server/memory.ts`, `dashboard/server/telemetry.ts`).
>
> **Core Thesis:** YourOS gets smarter and more tailored to you the more data you feed it and the more you use it—without collapsing under context rot. Rather than relying on lossy embedding/vector databases, YourOS uses **Reasoning-Driven Retrieval**: a lossless SQLite + FTS5 + mirrored Obsidian Markdown spine navigated via **Hierarchical Trees (`PageIndex` / `Corpus2Skill`)**, **Prospection-Guided Multi-Hop Retrieval (`PGR-TOT`)**, and **Parallel Reasoning Scanners (`RLM` Map-Reduce)**—paired with a **weekly Metamorphic OS Evolution loop** that learns from your live usage patterns and researches emerging AI/memory tooling to evolve YourOS alongside you.

---

## 1. Why Vectorless Reasoning-Retrieval Beats Embeddings for a Personal OS

1. **Context rot is architectural, not capacity-bound:** [Du et al. (EMNLP 2025)](https://aclanthology.org/2025.findings-emnlp.1264.pdf) showed context length alone drops reasoning accuracy **13.9%–85%** even with 100% perfect retrieval and whitespace padding; [Chroma (2025)](https://www.trychroma.com/research/context-rot) and [NoLiMa (ICML 2025)](https://arxiv.org/html/2502.05167) showed effective context collapses to **2%–25%** of advertised windows under coherent distractors.
2. **Cosine similarity cannot discover non-obvious cross-domain decisions:** [Google Research](https://arxiv.org/html/2510.13217v2) demonstrated that even strong embedders fail on reasoning-intensive queries where relevance requires *causal reasoning* rather than topical word overlap. A tax-residency planning query will rarely embed near a voice note about recurring international travel (which changes day-count rules) or a work thread about equity vesting timing.
3. **Embeddings are blind to negation, temporal validity, and stakes**, and lossy write-time chunk/summary replacement destroys **-22 pp** on LongMemEval-S and **-33 pp** on single-hop factual recall ([Fidelity Before Structure](https://arxiv.org/html/2601.00821)).
4. **Agentic lexical + tree + prospection + RLM outperform vector RAG:**
   - **Agentic `rg`/SQL/FTS5:** Outperformed vector search across model-harness pairs on LongMemEval-S (**93.1% vs. 75.9%–83.6%**, [Is Grep All You Need?](https://doi.org/10.48550/arxiv.2605.15184)).
   - **Prospection-Guided Retrieval (`PGR-TOT`, [EMNLP](https://doi.org/10.18653/2026.emnlp-main.2054)):** Simulating forward downstream consequences across domains achieved **nearly 3× the recall of Mem0/GraphRAG** on low-similarity personal facts and an **89–98%** human/judge win rate.
   - **Recursive Language Models (`RLM`, [MIT CSAIL](https://arxiv.org/html/2512.24601v3)):** Parallel clean-context sub-LM scanning hit **91.3–94.0%** on 6M–11M tokens (vs. 0.0% base single-window, 70.5% compaction) and **76.0%** vs. **0.1%** on pairwise cross-corpus synthesis.
5. **Local-first scale reality on modern personal hardware:** Even 5 full years of 2–4 hrs/day multilingual audio + messaging + email + work threads + web clips totals roughly **65M–225M tokens** (~150K–700K episodes/chunks). SQLite FTS5 + `rg` over mirrored Markdown + SQL entity/bi-temporal tables scans that in **<15 ms** locally with **zero vector DBs, zero C-extension maintenance, zero embedding drift, and instant consistency**.

---

## 2. Five Architectural Laws Implemented in YourOS

1. **Verbatim-First Immutable Spine, Disposable Re-Compilable Projections (`data/memory.db` + `data/vault/`):**
   - `episodes` stores 100% lossless verbatim source text (`raw_content` in the original language + `canonical_en` canonical English normalization) forever. Raw history is never overwritten by summaries.
   - `entities`, `memory_claims`, `memory_rollups`, and `data/vault/dossiers/` are versioned (`compiler_model`, `compiler_version`) derived views that can be wiped and re-compiled whenever stronger models arrive.
   - Live operational state (balances, subscriptions, deadlines, GitHub PRs, tasks) is **always queried live from `data/console.db`**—never cached solely as prose memories.
2. **Zero-LLM Critical Write Path + Sleep-Time Compute Consolidation:**
   - Every Brain entry, Raycast clip, UI comment, AI memory, or voice recording appends instantaneously to `data/memory.db` (`episodes` + FTS5 + mirrored Markdown in `data/vault/raw/`) with **zero LLM calls**.
   - **Operational Sync stays razor-slim:** `ingest_cli.ts --state` emits a compact Working Memory Header + Life Map Tree summary instead of dumping unbounded historical clips/memories; agents pull deep evidence on demand via `memory_cli.ts`.
   - **Nightly & Weekly Sleep-Time Consolidation** ([Letta/UC Berkeley](https://arxiv.org/html/2504.13171)) runs isolated frontier passes to extract atomic facts, decisions, and commitments from fenced verbatim transcripts, resolve canonical entities, maintain bi-temporal validity, compile Two-Layer Dossiers, and lint contradictions.
3. **Bi-Temporal + Provenance-Gated Truth (Anti-Loop & Anti-Wiki-Rot):**
   - Every claim in `memory_claims` carries `valid_from`, `valid_until`, `observed_at`, `ingested_at`, `superseded_by`, `conflict_policy` (`static_invariant` | `dynamic_lww` | `conditional_scoped` | `await_confirm`), `origin_class` (`owner_explicit` | `verified_system` | `primary_source` | `agent_inferred`), and `status` (`provisional` | `active` | `superseded` | `contradicted` | `archived`).
   - **Anti-Loop Gate:** `agent_inferred` claims start `provisional` (excluded from hard rules/briefings until corroborated independently or confirmed by you in the UI). `static_invariant` facts (tax IDs, passport numbers, legal entity rules) cannot be silently overwritten by casual chat remarks.
   - **Database = Source of Truth, Obsidian = Compiled View:** Mirrors `data/vault/dossiers/` as Two-Layer Pages (compiled summary above `---` re-verified every write; append-only dated evidence log below `---`), eliminating the silent-rot failure mode of pure Markdown LLM wikis ([Tuszynski](https://dev.to/michaeltuszynski/154-dead-links-fixed-43-of-my-sampled-wiki-pages-were-still-wrong-4ol7)).
4. **Three-Gear Vectorless Retrieval Engine (`memory_cli.ts`):**
   - **Gear 1 (<15 ms — Structured + Lexical Precision):** Exact Entity/Alias lookup (`2.0×`) + stopword-cleaned FTS5 BM25 (`OR` query builder) + active bi-temporal claims & rollups + read-time conflict cluster -> returns **distilled claims FUSED with verbatim episode excerpts**.
   - **Gear 2 (Agentic Tree & Archive Exploration):** Agent starts from the compact **Life Map Tree** (`memory_cli.ts --life-map` / `data/vault/INDEX.md`), reasons top-down over pillars and entity dossiers, drills into `--dossier <entity>`, runs `rg` over `data/vault/raw/`, and reads full verbatim episodes via `--episode <id>`.
   - **Gear 3 (RLM Parallel Scanning & Prospection):** Uses `memory_cli.ts --partitions` to slice weeks/months cleanly for parallel `flash` map workers + 2-hop **Prospection-Guided Retrieval (`PGR-TOT`)** -> frontier synthesis -> **4 Decomposed Binary Critics** executed in one zero-output-token pass via the calibrated decision gate (`ingest_cli.ts --critique-insights` / `scoreInsightsWithDecisionCritics`: Grounding/Live-State, Dedup/Rules, Prospective Personalization Value `PPV > 0`, Actionability) -> **MMR + fatigue re-ranking**.
5. **Metamorphic OS Evolution & Weekly Tech Radar (`os_evolution_log`):**
   - Because YourOS is built to adapt to you continuously, every weekly audit runs two compounding self-improvement tracks:
     - **Usage & Product Direction Synthesis (`memory_cli.ts --evolution-brief`):** Mines `ui_comments`, `user_actions`, `tab_attention`, `entity_attention` (high-dwell vs. silent-ignore), manual `search_query` patterns, `brain_entries` about workflows/tools, and Retrospective False-Negative Mining (what you had to search or do manually that the OS failed to anticipate).
     - **Weekly Frontier Tech Research Sweep:** Searches newly published research and open-source tools in agent memory, vectorless retrieval, context engineering, audio/lifelog pipelines, neural memory (Cartridges, Doc-to-LoRA, Titans/MIRAS, RLM), and personal AI OS patterns—filtering strictly for concrete upgrades that resolve your actual usage friction.
   - Logs deduplicated proposals into `os_evolution_log` and surfaces only the top 1–2 highest-conviction, ready-to-build upgrades in YourOS (`Brain -> OS Evolution` + selective `life_insights` with `action_prompt`).

---

## 3. Meetings, Voice Notes & Multilingual Audio Pipeline

Audio from the native macOS menu bar recorder (microphone + system output via Core Audio Process Tap), WhatsApp voice notes, local audio drops, or compatible wearable recorders (such as HeyPocket) flows through a zero-rot 5-stage pipeline into `data/memory.db`:
1. **Capture:** Native Mac WAV capture, local USB/Wi-Fi audio sync, or authenticated webhook ingestion (`/api/pocket/webhook`). Transcode raw audio to compact immutable Opus under `data/vault/audio/YYYY/MM/DD/` decoupled from `episode_id`.
2. **Hygiene:** Local VAD + drop `<3s` segments and silence hallucinations (`"Thank you."`, `[BLANK_AUDIO]`).
3. **Multilingual Cascade:** Preserve original-language verbatim transcript in `episodes.raw_content` (two-stage transcription + translation beats end-to-end speech translation on regional dialects and code-switching) and produce `episodes.canonical_en` English normalization asynchronously.
4. **Gated Diarization:** Bounded <=20-min overlapping windows; match known voiceprints at `cosine >= 0.50`, **only update stored voiceprints on clean non-overlapped speech at `cosine >= 0.70`** ([ThyVoice](https://doi.org/10.48550/arxiv.2609.39344)); namespace unknown speakers per episode (`speaker_1_ep_<id>`) so strangers never merge across recordings.
5. **Fenced Verbatim Extraction:** Always extract decisions, commitments, and facts directly from `<transcript>...</transcript>` verbatim text (never from lossy third-party built-in summaries), keeping the meeting tail intact where decisions cluster, and allowing explicit empty defaults (`no_decisions`) so casual banter never fabricates fake tasks.

---

## 4. Runtime Surface & Backup Integration

- **Storage:** `data/memory.db` (SQLite WAL, FTS5, zero external daemons) + `data/vault/` (Obsidian-ready Markdown mirror inside gitignored `data/`).
- **PQ-Encrypted Backups:** `dashboard/server/backup.ts` atomically snapshots BOTH `console.db` and `memory.db` (`VACUUM INTO`) inside every ML-KEM-1024 + ML-DSA-87 + AES-256-GCM `.acbak` encrypted archive synced to your chosen backup directory or cloud drive.
- **CLI (`dashboard/server/memory_cli.ts`):** `--life-map`, `--search`, `--dossier`, `--episode`, `--claims`, `--partitions`, `--lint`, `--evolution-brief`, `--lexicon [--format assemblyai|json|whisper|deepgram|md]`, `--lexicon-add`, `--backfill`, `--consolidate`.
- **Auto-Evolving ASR & Jargon Dictionary (`asr_lexicon`):** Continuously learns your personal vocabulary across every sync, nightly consolidation, and weekly audit—storing canonical spellings, pronunciation hints, observed STT mishearings, and priority weights across your personal names, work projects, domain jargon, and multilingual terms. Automatically exported on every update to `data/vault/assemblyai_stt_37_config.json` (ready-to-POST `keyterms_prompt` config), `data/vault/asr_lexicon.json` (with `post_asr_correction_map`), and `data/vault/asr_lexicon.md`.
- **Server APIs (`dashboard/server/index.ts`):** `GET /api/memory/overview`, `GET /api/memory/search`, `GET /api/memory/dossier/:id`, `GET/POST /api/memory/lexicon`, `PATCH/DELETE /api/memory/lexicon/:id`, `POST /api/memory/claim/:id/promote`, `POST /api/memory/claim/:id/dismiss`, `POST /api/memory/evolution/:id/status`, `POST /api/memory/consolidate`, `POST /api/memory/backfill`.
- **Longitudinal Eval Harness (`dashboard/server/memory_eval.ts`):** Verifies all 5 LongMemEval axes (Extraction, Multi-Session Alias Resolution, Bi-Temporal Supersession + Static Invariant Protection, Temporal Filtering, Abstention + Provisional Anti-Loop Gate) on every architecture or model upgrade.
