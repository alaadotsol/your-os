# YourOS Anti-Context-Rot Multi-Subagent Sync Architecture

YourOS is an AI-managed personal operating system that adapts to you the more data you feed it and the more you use it. On a configurable schedule (for example every 5 hours, `0 */5 * * * <YOUR_TIMEZONE>`), it synthesizes signals across whatever sources you choose to connect—personal and work email, Google Calendar, Slack, Telegram, GitHub, Datadog, Better Stack, X, Discord, WhatsApp, financial accounts, web clips, and voice recordings (Mac meetings, voice notes, or wearable recorders such as HeyPocket).

Every interaction you take inside YourOS—`Ctrl + Right-Click` comments, completion notes, snoozes, dismissals, saved clips, and natural attention patterns—trains the system's persistent memory and behavioral profile so each sync becomes higher-signal and more tailored to how you actually live and work.

## Model & Effort Tiering

- **Layer 1 Calibrated Decision Gate & Decomposed Binary Critics:** Fast low-cost calibrated decision classifier (e.g. Google Decisions API `gemini-decision-2`, with automatic fallback to compatible OpenRouter classifiers) across Realtime Cortex L1 noise/signal gating, cross-app Auto-Clear verification, Autonomous OS Builder pre-gating, Error Self-Healer transient/config triage, Calendar Sync pre-gating & confidence calibration, Raycast Web Clipper semantic tagging, and the 4 Decomposed Binary Critics (`ingest_cli.ts --critique-insights`).
- **Coordinator & Weekly Deep Auditor:** Balanced frontier reasoning tier (e.g. `medium` reasoning effort) for cross-source correlation, deduplication, and briefing synthesis without overspending on heavy reasoning.
- **Stage 1 Domain Harvesters (5x parallel) & Stage 3 Retroactive Auditor:** Fast high-throughput tier (`Model: "flash"`) for isolated extraction, multilingual comprehension/translation into your canonical dashboard language, and post-ingest verification.

To prevent context rot as your connected sources grow, **never** run a single monolithic prompt that loads raw emails, PDFs, chat threads, monitoring alerts, and git logs into one context window. Always execute the 4-stage isolated pipeline below.

## Stage 0: Coordinator State Snapshot & Horizon Detection (Clean Slim Context)

1. Read `AGENTS.md` (your workspace rules and configured domain invariants).
2. Harvest recent high-signal owner intentions from local agent chats (zero-LLM, local-only, skips automated sync logs) and export the slim Working Memory Header + Anticipation Context (`memory_life_map` including `os_evolution_radar` and active `decision`/`commitment`/`os_direction` claims, plus `anticipation_context.triggers`) to disk so worker subagents only read their narrow slice:
   ```bash
   mkdir -p raw/daily_inbox
   bun run dashboard/server/memory_cli.ts --harvest-conversations
   bun run dashboard/server/ingest_cli.ts --state > raw/daily_inbox/current_state.json
   ```
3. Refresh live balances and market/wallet positions (when financial tracking is enabled):
   ```bash
   bun run dashboard/server/ingest_cli.ts --refresh-crypto
   ```
4. **Vectorless On-Demand Memory Recall & Anticipation (`memory_cli.ts`):** Whenever any Stage 1 worker, the Stage 2 Coordinator, or the Stage 3 Auditor needs historical evidence beyond the slim state header (past recordings, older Raycast clips, conversation intentions, entity dossiers, superseded claims, or past decisions), query `data/memory.db` directly instead of loading raw archives into context:
   - `bun run dashboard/server/memory_cli.ts --life-map` (compact hierarchical Life Map Tree for `PageIndex`-style top-down navigation)
   - `bun run dashboard/server/memory_cli.ts --anticipation` (deterministic unlock transitions, approaching `<=72h` milestones, blocked projects, and research angles)
   - `bun run dashboard/server/memory_cli.ts --search "<query>"` (exact entity/alias + contextual FTS5 BM25 + active bi-temporal claims fused with verbatim excerpts)
   - `bun run dashboard/server/memory_cli.ts --dossier <entity_or_alias>` (Two-Layer entity dossier + full timeline)
   - `bun run dashboard/server/memory_cli.ts --episode <id>` (lossless verbatim content)
   - Full architecture spec lives in `docs/LONG_TERM_MEMORY_ARCHITECTURE.md`.

## Stage 1: Parallel Isolated Domain Harvesters (5 Core + Conditional Worker F)

Launch **5 independent subagents in parallel** via `invoke_subagent` (`TypeName: "self"`, `Model: "flash"`), plus **conditional Worker F** whenever `anticipation_context.ready_for_prep_count > 0` or `ready_for_build_count > 0`. Each subagent has a fresh context window, owns strictly ONE domain, operates **strictly read-only** against external accounts, writes compact normalized structured JSON to its assigned file under `raw/daily_inbox/`, and replies to the coordinator with a 3-line summary only (never raw email/chat/log bodies).

| Worker | Role | Sources Owned | Output File |
| --- | --- | --- | --- |
| **Worker A** | `Finance Harvester` | Financial emails, statements, and receipts across connected email accounts (read-only), local statement/PDF parsing, brokerage & bank updates, recurring subscriptions, tax/accounting notices, shared household ledger entries, and any allowlisted accounting/finance bots. | `raw/daily_inbox/stage1_finance.json` (`transactions`, `subscriptions`, `balances`, `household_entries`, `compliance_events`, `complete_tasks`, financial `insights`) |
| **Worker B** | `Life & Calendar Harvester` | Google Calendar (read-only events), non-financial life/admin emails (visas, renewals, bank disputes with deadlines, travel/flights/hotels/cancellations, deliveries, medical/insurance claims), personal Telegram chats/groups, plus `unseen_user_actions` on Radar/Documents. **Automatic Calendar Extraction:** Whenever an email or chat confirms, books, or reschedules a concrete timed meeting, appointment, call, flight, hotel check-in, or reservation not already in Google Calendar (checking `calendar_sync_state`), emit a structured `calendar_events` entry (`action: "upsert" \| "update"`, RFC3339 timestamps in your local timezone, `domain: "personal" \| "work"`, `confidence`, `is_confirmed`). **Live Tracking & Status Enrichment:** Whenever an email or open `life_radar` item has a direct parcel tracking or live-status URL (e.g., DHL, FedEx, UPS, Shopify trackers), save the direct link in `life_radar.url` and fetch public status checkpoints (never bypassing CAPTCHAs) to enrich `life_radar.summary` and `due_date`. | `raw/daily_inbox/stage1_life.json` (`life_radar`, `tasks`, `calendar_events`, `complete_tasks`, `resolve_radar_keys`, life/travel `insights`) |
| **Worker C** | `Work Signals Harvester` | Strictly scoped to `work_project_scope.owned_repos` in `current_state.json` (plus direct work mentions/DMs and owned infrastructure). Checks connected work tools (Slack, Discord, work Telegram groups, Datadog/Better Stack monitors for owned services, GitHub PRs/CI via `gh` on owned repos). Strictly ignores repositories in `work_project_scope.muted_repos`, automated dependency spam, and unrelated corporate billing chatter. Uses canonical severity values (`critical`, `warning`, `info`). Reads full thread context and surfaces only breaking migrations, deadlines, infra changes, security findings on owned repos, or direct mentions. **Work Meetings & Reschedules:** Emits structured `calendar_events` (`domain: "work"`) whenever work channels confirm or move a concrete meeting. | `raw/daily_inbox/stage1_work.json` (`work_signals`, `calendar_events`, `resolve_work_keys`) |
| **Worker D** | `Brain & Social Harvester` | Read-only social bookmarks/mentions (e.g. X MCP), newly clipped articles & personal notes from the **Raycast Web Clipper** (`recent_brain_clips` and `saved_web_clip` in `current_state.json`), and voice-note/meeting transcripts (Mac recorder, HeyPocket, or Obsidian vault drops). Never scans Telegram Saved Messages (`me`), OTP service chat `777000`, cold outreach DMs, or muted/archived broadcast channels. Distills only high-signal memories, ideas, and actionable connections from your saved clips and notes. | `raw/daily_inbox/stage1_brain.json` (`brain_entries`, knowledge `insights`, optional `tasks` when a clip note implies a real follow-up) |
| **Worker E** | `WhatsApp & Multilingual Harvester` | Strictly read-only local WhatsApp MCP (`whatsapp_status`, `whatsapp_get_digest`, `whatsapp_list_chats`, `whatsapp_get_messages`, `whatsapp_search_messages`) across all connected accounts (`primary`, `secondary`, or custom labels). Comprehends multilingual chats, regional dialects, and code-switching natively and translates all extracted signals, summaries, deadlines, amounts, and notes into clear canonical English (or your chosen canonical language) before writing output. Respects per-chat `ai_policy` (`block`/`mute` chats are excluded automatically) and ignores casual greetings. Emits structured `calendar_events` when chats schedule or move concrete plans. | `raw/daily_inbox/stage1_whatsapp.json` (`life_radar`, `tasks`, `calendar_events`, `brain_entries`, `insights`, `finance_notes`) |
| **Worker F (Conditional)** | `Anticipation & Autonomous Execution Dispatcher` | Spawns ONLY when `anticipation_context.ready_for_build_count > 0` or `anticipation_context.ready_for_prep_count > 0`. For YourOS code/feature/bugfix requests (`action_mode: "execute_build"` or voice-note OS requests), evaluates and dispatches directly via `bun run dashboard/server/autopilot_cli.ts --evaluate '<json>'` so the Autonomous OS Builder decides whether to implement them in the background (learning from your past approvals, rejections, and reverts) and notifies you. Reserves concise research briefs strictly for non-code external milestones (e.g. upcoming tax advisor calls or travel prep). | `raw/daily_inbox/stage1_anticipation.json` (dispatched `autopilot_build_ids`, or at most 1 external brief when genuinely useful) |

Adding a future source (e.g. Apple Health, Linear, Notion, brokerage APIs) simply adds one isolated Stage 1 worker without adding a single token of noise to the other workers or the coordinator.

## Stage 2: Coordinator Cross-Source Correlation, Comments, Memory & Atomic Ingest

1. Read ONLY `current_state.json` (specifically `open_ui_comments`, `ai_memories`, `unseen_user_actions`, `recent_user_actions_30`, `recent_completion_notes`, `recent_brain_clips`, `documents_summary`, `attention_profile`, `life_radar_state`, and `work_signals_state`) and the 5 compact Stage 1 JSON files (`stage1_finance.json`, `stage1_life.json`, `stage1_work.json`, `stage1_brain.json`, `stage1_whatsapp.json`).
2. **Apply User UI Comments, Normalize Output & Respect Permanent AI Memories (Highest Priority):**
   - **Canonical Language Hygiene:** Normalize every ingested string (`briefing`, `life_radar`, `tasks`, `life_insights`, `brain_entries`, `work_signals`, notes) into clean, natural English (while keeping verbatim original-language text preserved in `data/memory.db`).
   - Treat every active rule in `ai_memories` as a permanent standing constraint across all domains (for example, never surfacing items you explicitly marked as handled automatically).
   - Process every item in `open_ui_comments` (left via `Ctrl + Right-Click` on any element in YourOS):
     - Apply the requested change directly to the relevant data (`resolve_radar_keys`, `resolve_work_keys`, `apply_insight_keys`, `dismiss_insight_keys`, `complete_tasks`, updated `subscriptions`, `transactions`, `briefing`, etc.).
     - Clear each handled comment in the same atomic ingest payload via `resolve_comments: [{ id, resolution, memory_rule, memory_domain }]`. When `remember_forever` is true, always write a crisp, generalizable `memory_rule` so it is persisted in `ai_memories` permanently.
   - **Reactive Cross-App Cleanup & Active Auto-Clear Detection (`auto_cleared`):** Cross-check `documents_summary`, `open_tasks`, `compliance_events_state`, `life_radar_state`, `insights_state`, `work_signals_state`, and `user_actions` against ALL incoming sources (Sent emails, chat replies, GitHub PRs, monitoring recoveries, and voice notes). Whenever live evidence proves you already completed, sent, or resolved an open item, emit `auto_cleared: [{ entity_type, dedupe_key, reason, detected_source }]` so YourOS automatically clears the item, cascades across connected sibling tables, and writes a persistent notification to `app_notifications`.
   - **Timeframe Prioritization:** Never clutter active Advice or Radar with distant (>6 months away) routine deadlines that require zero action today. Keep them tracked quietly in `documents` until 60 to 90 days ahead.
   - **Automatic Google Calendar Sync (`calendar_events`):** Merge and deduplicate `calendar_events` from Workers A, B, C, and E against `calendar_sync_state.recent_synced_events`. `runAgentIngest()` enqueues them into `calendarSync.ts`, which deduplicates across configured personal and work calendars, routes work vs. personal events automatically, silently creates/reschedules high-confidence confirmed events (`--send-updates none`, zero guest invites), and queues tentative events for 1-click review in `Integrations -> Calendar Sync`.
   - **Single-Home Action Rule (Zero Cross-Table Duplicates):** Every real-world action lives in strictly ONE table: dated tax/government/bank filings in `compliance_events`, external parcels/travel/visas/disputes in `life_radar`, personal/work to-dos in `tasks`, and non-obvious strategic advice/opportunities in `life_insights`. `runAgentIngest()` also enforces a deterministic cross-table anti-duplicate gate (`dashboard/server/crossLink.ts`) and cascades completion across connected tables automatically.
   - **Actionable Follow-Up Links (`links`):** On every item that involves external follow-up, populate `links: [{ label, url, kind, note }]` with direct clickable URLs (signing links, email thread URLs, carrier trackers, billing portals, Slack/Discord threads, GitHub PRs, monitoring alerts).
   - **Selective Action Prompts (`action_prompt`) & Proactive Background Actions (`suggested_actions`):** Only attach an `action_prompt` where pasting a prompt into a coding or research agent genuinely makes sense (e.g. benchmarks, PRs, codebase audits). Leave `action_prompt: ""` on simple reminders. Attach 1 to 3 bespoke `suggested_actions` when an item benefits from 1-click background lookups, drafts, or verifications, and continuously calibrate against `attention_profile.prompt_calibration`.
   - **Behavioral Attention & Silent-Ignore Learning (`attention_profile`):** Read `attention_profile` on every sync:
     - Review `silently_ignored_active` (active items shown >=3 sessions with zero engagement): demote or dismiss low-value noise (while never auto-dismissing urgent legal, tax, or cancellation deadlines).
     - Weight future Radar, Advice, and Work surfacing toward sources and domains with high `engage_rate_pct` and `avg_dwell_sec`, and tighten filtering on low-engagement noisy sources. This feedback loop is how YourOS continuously adapts to your preferences the more you use it.
3. **Cross-Source Correlation & Horizon Anticipation (Core Value):** Actively connect dots across sources before emitting signals or advice:
   - **Unlock Transitions & Direct Autonomous Execution:** State transitions (deliveries, new trial subscriptions, accepted `os_evolution_log` items) are logged into `state_transitions` and live-mirrored into `data/memory.db`. Route actionable YourOS improvements directly through the Autonomous OS Builder (`autopilot_cli.ts --evaluate`) instead of creating passive cards.
   - **Partner Chats / Email <-> GitHub PRs & Team Channels:** Correlate external breaking changes or migration deadlines directly against open/merged PRs and internal engineering threads so completed engineering work is marked done and only real remaining release steps stay surfaced.
   - **Team Chat <-> Incident Monitoring:** Auto-resolve production alerts when engineering threads confirm the root cause is deployed and fixed.
   - **Statements / Receipts <-> Tax & Compliance:** Connect bank/brokerage statements and invoices to upcoming tax filings and bookkeeping deadlines.
   - **Calendar Travel <-> Spend & Deadlines:** Flag avoidable foreign-transaction fees during trips and link hotel/flight cancellation cutoffs to visa or schedule changes.
   - **Done-with-Note Follow-Ups (`recent_completion_notes` & `unseen_user_actions[].details.completion_note`):** When you mark any item Done via `Ctrl+Click` with a completion note describing a future check-in or waiting condition, schedule a clean future-dated follow-up; if the note records delegation or permanent closure, respect it and never reopen the item.
   - **Saved Web Clips & Notes <-> Active Projects & Life:** Inspect `recent_brain_clips`. When a saved article plus your personal `user_note` connects meaningfully to your active repos, finances, or goals, surface a selective `life_insights` recommendation or follow-up task; keep pure reference reads quietly organized in Brain.
   - Never re-flag or reopen anything marked `done`, `snoozed` (until `snoozed_until`), or `dismissed`.
4. Author the fresh `briefing` object (`headline`, `summary`, `priorities`, `advice`, `sources_scanned`, `cadence`) and merge into `raw/daily_inbox/latest_ingest_payload.json`, then apply atomically:
   ```bash
   bun run dashboard/server/ingest_cli.ts --ingest raw/daily_inbox/latest_ingest_payload.json
   ```

## Stage 3: Retroactive Auditor Subagent (Fresh Context Double-Check)

Immediately after Stage 2 `--ingest` succeeds, launch a **fresh-context subagent** (`Role: "Retroactive Console Auditor"`, `TypeName: "self"`, `Model: "flash"`). It has zero prior bias from Stage 1 or Stage 2.

Its exact checklist:
1. Run `bun run dashboard/server/ingest_cli.ts --audit-snapshot` and read `AGENTS.md` + `raw/daily_inbox/latest_ingest_payload.json`.
2. Verify all configured **Domain Invariants**:
   - Pass-through / third-party flows remain tagged (`pt = 1`) so personal economics stay isolated.
   - Employer-paid tools and corporate-card subscriptions stay tagged `billed_to_user = 0`.
   - Refunds net back to their original spend category/merchant; balances never regress `as_of` dates or get fabricated.
3. Verify **User Action, Comment & Memory Respect**:
   - Confirm `open_ui_comments` is empty (every right-click comment was acted on and cleared) and zero active rules in `ai_memories` were violated.
   - Confirm nothing recently marked `done`, `snoozed`, or `dismissed` in `recent_user_actions_30` was re-flagged in `current_ai_briefing` or duplicated across tables.
4. Verify **Signal-to-Noise, Language Normalization & Dedup Hygiene**:
   - Confirm 100% of dashboard entries are clean, concise, and normalized in your canonical language.
   - Catch duplicate Radar/Work/Insight items, stale past-due items (`stale_past_due_radar`), week-old stale work alerts (`stale_open_work_7d`), raw chat banter, or generic fluff advice.
5. Verify **Briefing Accuracy**:
   - Every deadline, figure, and claim in `current_ai_briefing` must match the live SQLite state.
6. **Auto-Patch if Needed**:
   - If clean, reply `AUDIT_PASS` in 2 lines.
   - If any issue is found, write a targeted corrective patch to `raw/daily_inbox/retroactive_patch.json`, apply via `ingest_cli.ts --ingest`, and reply `AUDIT_PATCHED` with the exact fixes.

## Nightly Sleep-Time Consolidation & Vectorless Long-Term Memory

Heavy long-horizon synthesis is decoupled from the operational sync into a dedicated **Sleep-Time Compute** pass (`nightly-memory-consolidation`, e.g. `0 3 * * * <YOUR_TIMEZONE>`):
1. Run `memory_cli.ts --lint` and `memory_cli.ts --life-map` to inspect unconsolidated episodes (new Brain clips, voice notes, meeting transcripts, UI comments, resolved actions).
2. Read full verbatim text for unconsolidated episodes (`--episode <id>`)—never extract durable facts from lossy third-party AI summaries—and extract canonical **decisions, commitments, world facts, and preferences** with strict bi-temporal bounds (`valid_from`, `valid_until`, `conflict_policy`, `origin_class`). Agent-inferred claims enter `provisional` status until independently corroborated or confirmed by you.
3. Update canonical entity dossiers (Two-Layer pages: compiled truth above `---` re-verifying the lead paragraph; append-only dated evidence below `---`), evolve the **ASR & Jargon Dictionary** (`lexicon_terms` for domain terminology, names, tech jargon, and observed transcription mishearings), and compile Daily/Weekly/Monthly rollups via `memory_cli.ts --consolidate <payload.json>` (which automatically refreshes `data/vault/` and the ASR lexicon exports).

## Weekly Deep Retroactive Audit & Metamorphic OS Evolution

In addition to the Stage 3 check after every sync, `weekly-retroactive-audit` runs weekly (e.g. Sundays `0 9 * * 0 <YOUR_TIMEZONE>`) across **four pillars**:
1. **7-Day Financial & Operational Drift Audit:** Verify all domain invariants, hunt recurring hidden leaks (FX fees, duplicate subscriptions, idle cash), prune stale items, and calibrate active recommendations against `recent_user_actions_30` and `attention_profile`.
2. **Sleep-Time Memory Consolidation, RLM Sweep & Prospection (`PGR-TOT`):** Run `memory_cli.ts --lint` and `--partitions --granularity week`, synthesize the weekly rollup + entity dossier updates, run **Prospection-Guided Retrieval** across your life pillars to catch non-obvious cross-domain collisions (for example, travel plans colliding with tax residency rules, vesting schedules, or personal commitments), and filter candidate insights through the 4 Decomposed Binary Critics (`bun run dashboard/server/ingest_cli.ts --critique-insights <candidates.json>` — Grounding/Live-State, Dedup/Rules, Prospective Value, Actionability).
3. **Retrospective False-Negative Mining & Usage Direction Synthesis (`memory_cli.ts --evolution-brief`):** Inspect what you manually searched for, edited, commented on (`ui_comments`), dwelled on vs. silently ignored (`tab_attention`, `entity_attention`), and clipped/recorded about YourOS itself—modeling how your usage patterns and needs are evolving so YourOS continuously molds itself around you.
4. **Weekly Frontier Tech Research Sweep:** Run focused searches (`web_search_exa`) on newly published breakthroughs in **long-term agent memory, vectorless/reasoning retrieval, context engineering, audio/lifelog pipelines, neural memory (Cartridges, Doc-to-LoRA, Titans/MIRAS, RLM), and personal AI OS patterns**. Filter strictly for concrete upgrades that address this week's real usage friction, log deduplicated entries in `os_evolution_log` via `memory_cli.ts --consolidate`, and surface only the top 1–2 highest-conviction, ready-to-build proposals in YourOS (`Brain -> OS Evolution` + selective `life_insights`).
