[Reference index](README.md) · [Next · Integrations](05-integrations.md)

# 04 · Memory from capture to retrieval

Follow a record from the live database to its searchable copy, then check what undo or a later sync can change.

## Shape

```
sources ──► runAgentIngest ──► console.db (live state) ──► post-commit mirror ──┐
UI mutations / clips / comments ──► console.db ──► best-effort mirror ──────────┤
realtime events, voice, chat harvester ─────────────────────────────────────────┤
                                                                                ▼
                        memory.db: episodes+FTS ─ claims ─ entities ─ rollups ──► data/vault
                                                   ▼
                              search / dossier / life map / Brain Atlas
```

- `console.db` and `memory.db` are separate SQLite files with no shared transaction. Paths come from `CONSOLE_DB_PATH`, `MEMORY_DB_PATH`, `VAULT_DIR` ([db.ts:5-9](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/db.ts#L5-L9), [memory.ts:8-9](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L8-L9)).
- Text retrieval uses aliases, FTS5 BM25 and substring scoring. Voiceprint matching separately uses speaker embeddings.
- Nothing in the traced code consolidates episodes on its own. Claims beyond mirrored rules, and all rollups, must be submitted to consolidation.

## 1. Entry points into the pipeline

| Source | Path |
|---|---|
| Agent batch | `ingest_cli.ts --ingest <file\|->` ([ingest_cli.ts:34-45](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest_cli.ts#L34-L45)) or `POST /api/agent/ingest` ([index.ts:2496-2501](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2496-L2501)) |
| Brain pipeline | `POST /api/brain/ingest`, wrapped into `runAgentIngest` ([index.ts:3813-3830](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3813-L3830)) |
| Web clip | `POST /api/brain/clip`, direct insert then mirror ([index.ts:3165-3185](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3165-L3185)) |
| UI comment | insert `ui_comments`, then mirror ([index.ts:4049-4064](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4049-L4064)) |
| UI mutations | `actionMutations.ts`, `safeMirror` swallows errors ([actionMutations.ts:539-547](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/actionMutations.ts#L539-L547)) |
| Realtime events | events reaching the worker can be copied as `rt:<event_key>` before Layer 0. Earlier chat drops and Datadog, Better Stack and Hyperliquid are exceptions ([realtimeCortex.ts:697-723](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L697-L723), [realtimeCortex.ts:927-928](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L927-L928)) |
| Voice | writes an episode and resyncs the vault directly ([pocket.ts:2357-2371](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/pocket.ts#L2357-L2371)) |
| Local agent chats | harvester, manual CLI only |

The 5-hour multi-agent sync is a prompt workflow ([AI_SYNC_ARCHITECTURE.md:36-57](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/docs/AI_SYNC_ARCHITECTURE.md?plain=1#L36-L57)). Separately, the daemon's realtime layer can build payloads and call `runAgentIngest` itself ([realtimeCortex.ts:820-960](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L820-L960)).

## 2. `runAgentIngest`

[ingest.ts:1571-1665](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1571-L1665) defines the following order.

1. A single `console.db` transaction covers transactions, subscriptions, balances, tasks, household, compliance, insights, brain entries, radar, work signals, auto-clears, briefing and `agent_runs` row, then AI memories and comment resolutions.
2. `reconcileCrossEntityState`.
3. `reconcileConnectedActions`.
4. `mirrorIngestToMemory`.
5. Calendar candidates are queued.

### Replay and consistency

- Upserts key on `external_key`, `id` or `dedupe_key`. A row with no `dedupe_key` can be inserted again on replay.
- New tasks, compliance, insights and radar items pass a cross-table duplicate gate ([crossLink.ts:492](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/crossLink.ts#L492)).
- Resolved or snoozed radar stays so ([ingest.ts:862-879](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L862-L879)). A resolved work signal reopens only on a newer `occurred_at` ([ingest.ts:960-975](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L960-L975)).
- Steps 2-5 are outside the transaction. The memory mirror catches all errors and only warns ([ingest.ts:1437-1568](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1437-L1568)), so `ok: true` does not prove `memory.db` was updated.

### What gets mirrored

| console.db data | Live ingest ([ingest.ts:1443-1565](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1443-L1565)) | `--backfill` ([memory.ts:1490-1653](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L1490-L1653)) |
|---|---|---|
| brain_entries | payload entries | all |
| tasks | touched keys | **not included** |
| life_radar, life_insights | touched keys | all |
| ai_memories → claims | payload + promoted comments | all |
| ui_comments | no (mirrored at creation) | all |
| work_signals | no | all |
| compliance_events, documents | no | no (despite the "documents" code comment) |

- Items without a `dedupe_key` are skipped by the touched-key mirror.
- A batch refreshes the vault only if `lexicon_terms` changed something ([ingest.ts:1554-1564](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1554-L1564)).

## 3. `memory.db`

See [memory.ts:56-232](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L56-L232).

| Table | Holds |
|---|---|
| `episodes`, `episodes_fts` | source text and its search index. `consolidated_version`, `archived` |
| `entities`, `entity_aliases` | canonical subjects, dossier text, alias lookup |
| `memory_claims` | typed statements with status, validity window, origin, evidence IDs |
| `memory_rollups` | period summaries |
| `os_evolution_log`, `asr_lexicon` | upgrade proposals, speech vocabulary |
| `memory_consolidation_runs` | run log |

### Episodes are mutable

[memory.ts:360-457](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L360-L457) upserts by ID. The docs call episodes lossless and never overwritten ([LONG_TERM_MEMORY_ARCHITECTURE.md:25-28](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/docs/LONG_TERM_MEMORY_ARCHITECTURE.md?plain=1#L25-L28)). The update path has three relevant branches.

- A same-length or longer `raw_content` replaces the old one. No version history.
- A shorter one is kept out of the table, but `canonical_en` and `content_hash` still change, and FTS is rebuilt from the *incoming* text ([memory.ts:413-453](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L413-L453)). Table and index can then disagree.
- Archived episodes leave the FTS index.

Mirrored rows are rendered snapshots. A task episode `task:<dedupe_key>` contains its current status line ([memory.ts:1415-1448](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L1415-L1448)), so later updates replace earlier states.

## 4. Claims and entities

### Claim states

```
owner/verified/primary ─► active (default)
agent_inferred ─► provisional ──2 distinct evidence IDs──► active
active/provisional ─► superseded   (explicit target, or dynamic_lww)
challenge to static_invariant by a weaker origin ─► new claim = contradicted
promote ─► active        dismiss ─► archived
```

See [memory.ts:612-760](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L612-L760).

- Automatic supersession needs `dynamic_lww`, a subject, a predicate and an incoming `active` status. The old row gets `valid_until` and `superseded_by`.
- Static protection runs only for rows selected as supersession targets. A `conditional_scoped` write with no `supersedes_claim_id` never checks them.
- `origin_class` is supplied by the caller. Evidence IDs are not checked against `episodes`.
- Promotion is a plain status update, so it does not supersede rivals ([index.ts:3307-3343](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3307-L3343), [memory.ts:2315-2328](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L2315-L2328)). `--lint` reports the resulting duplicate predicates ([memory.ts:2089-2162](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L2089-L2162)).

### Entities

- `upsertEntity` writes the row plus name, ID and given aliases ([memory.ts:471-526](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L471-L526)).
- `resolveEntityIds` does exact match, then whole-word alias scan over all aliases of 3+ characters ([memory.ts:542-587](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L542-L587)).
- `mergeEntities` moves claims and aliases and deletes the source ([memory.ts:528-540](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L528-L540)). It does not remove the old dossier file.
- Seeding adds one product topic, starter evolution rows, no personal entities ([memory.ts:882-965](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L882-L965)). Ingest does not create people or orgs. Consolidation does.

## 5. Consolidation and vault

`runMemoryConsolidation` ([memory.ts:2262-2401](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L2262-L2401)) accepts episodes, entities, merges, claims, promote/dismiss IDs, consolidated marks, rollups, evolution items and lexicon terms. It applies them one by one, without an enclosing transaction, then syncs the vault and logs a run. Reach it through `memory_cli.ts --consolidate` or `POST /api/memory/consolidate`.

`syncVaultMirror` ([memory.ts:2403-2585](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L2403-L2585)) writes files from the database.

- `dossiers/<type>/<slug>.md` contains a compiled summary, state, active claims, then an evidence log.
- `rollups/`, `INDEX.md`, three lexicon files.
- `raw/YYYY/MM/DD/` for the newest **400** unarchived episodes.

The "append-only" log is regenerated from at most 50 claims each time. Files are overwritten, never pruned, and hand edits are not read back.

**Scheduling.** Nightly and weekly consolidation are agent prompts ([AI_SYNC_ARCHITECTURE.md:105-118](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/docs/AI_SYNC_ARCHITECTURE.md?plain=1#L105-L118)). No repo scheduler for them was found. The installer’s 03:30 job runs a backup ([install.sh:322-348](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/install.sh#L322-L348)).

## 6. History and reconciliation

Three independent mechanisms affect what the user can recover.

**Undo/redo** (`console.db.action_history`).

- Stores before/after rows for an allowlist of 12 tables, capped at 30 entries. A new action drops the redo branch ([history.ts:7-36](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/history.ts#L7-L36), [history.ts:343-403](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/history.ts#L343-L403)).
- Only session-authenticated mutations record it ([index.ts:1952-1986](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1952-L1986)). Ingest does not.
- Apply uses `INSERT OR REPLACE` or `DELETE` ([history.ts:451-502](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/history.ts#L451-L502)). It never touches `memory.db`, so episodes keep the pre-undo state.

**Claim supersession** is memory's own history (section 4).

**Reconciliation** repairs live state.

- `reconcileCrossEntityState` fixes subscription links, closes tasks for resolved subscriptions, filings and documents ([reconcile.ts:356-437](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/reconcile.ts#L356-L437)).
- `reconcileConnectedActions` heuristically cascades done state across tasks, radar, compliance and insights over 14 days ([crossLink.ts:1152-1283](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/crossLink.ts#L1152-L1283)), mirroring some cascaded rows.
- `reconcileSystemHygiene` dismisses duplicate insights, archives legacy prep kits ([crossLink.ts:1285](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/crossLink.ts#L1285)).
- The first two run after ingest and at server start. Startup also runs the hygiene pass ([index.ts:653-654](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L653-L654), [index.ts:5736](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5736)).

## 7. Retrieval

`searchMemory` ([memory.ts:1667-1894](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L1667-L1894)).

1. Resolve entities from the query.
2. Score the 300 most recently updated claims in the allowed statuses. The weights are entity hit +4, term substring +1.5, owner +0.6, provisional ×0.7.
3. FTS5 `OR` query over episodes with source and date filters.
4. Prepend episodes cited by the top five claims.
5. Attach up to four rollups and matched dossiers.

### Query boundaries

- Without `as_of`, `valid_from`/`valid_until` are not applied.
- Source and date filters do not apply to claims, and cited episodes bypass both them and `archived=0` ([memory.ts:1797-1820](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L1797-L1820)).
- Claims older than the 300-row window are invisible.
- A punctuation-only or empty query can return recent episodes or claims.

Other readers include `getEntityDossier` ([memory.ts:1896-1961](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L1896-L1961)), `buildLifeMapTree` ([memory.ts:1963-2039](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L1963-L2039)), `--episode`, `--partitions`. `ingest_cli --state` injects a life map, up to 20 active decisions and an anticipation brief into agent context ([ingest.ts:1980-2030](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1980-L2030)).

The documented "Gear 3" prospection and parallel scanning ([LONG_TERM_MEMORY_ARCHITECTURE.md:54-57](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/docs/LONG_TERM_MEMORY_ARCHITECTURE.md?plain=1#L54-L57)) is an agent procedure. The code provides partitions and an anticipation brief. A caller supplies the model loop.

## 8. Conversation harvester

[conversationHarvester.ts:94-224](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/conversationHarvester.ts#L94-L224), run by `memory_cli.ts --harvest-conversations [--days 14 --max 40]`.

- Reads `$ANTIGRAVITY_BRAIN_DIR` or `~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl`. It does not parse Claude Code or Codex transcripts.
- Keeps only explicit user input. Skips conversations whose first prompt matches automation markers.
- Regex tags select intent prompts. The last 12, clipped to 650 characters, form one `antigravity_chat:<id>` episode marked `owner_explicit`.
- The saved episode is a filtered digest. It creates no claims and does not sync the vault.

## 9. Brain Atlas

- `GET /api/memory/brain-graph` calls `buildBrainGraph` ([index.ts:3222-3225](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3222-L3225), [brainGraph.ts:145-821](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/brainGraph.ts#L145-L821)).
- The server computes the graph per request. It reads both databases.
- Nodes are capped by kind (for example 40 entities, 90 brain entries, 50 claims). Lobes and hemispheres are decorative classification.
- Edges mix stored links (claim subject/object, evolution prep kit) with heuristics (alias mentions, token and tag overlap). Some edges exist only at display time.
- `BrainTab` shows a client-built bootstrap graph until the server graph arrives or if the fetch fails ([BrainTab.tsx:109-137](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/components/BrainTab.tsx#L109-L137), [brainAtlasGeometry.ts:827](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/brainAtlasGeometry.ts#L827)). Atlas search filters loaded nodes locally. The server’s `searchMemory` has a different query path.
- The GET seeds `memory.db` if needed ([brainGraph.ts:146](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/brainGraph.ts#L146)).

## 10. Traced examples

**Comment to rule** (covered by a test, [ingest.test.ts:312](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.test.ts#L312)).

1. Comment saved in `ui_comments` (`open`), episode `ui_comment:<id>` written.
2. Batch sends `resolve_comments`. Status becomes `applied`.
3. With `remember_forever` or `memory_rule`, `ai_memories` gets `comment_mem_<id>` ([ingest.ts:1384-1422](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1384-L1422)).
4. Mirror creates claim `mem_rule:comment_mem_<id>` with status `active` and flags `owner_explicit`, `conditional_scoped` ([memory.ts:1313-1339](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L1313-L1339)).

The claim carries no evidence ID, so it is not linked to the comment episode. The episode still says nothing about the resolution until backfill.

**Clip.** `brain_entries` row → `brain:<dedupe_key>` episode with note, summary and content → FTS → Atlas occipital node.

**Static fact** (eval fixture, [memory_eval.ts:25-75](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory_eval.ts#L25-L75)) uses an owner `static_invariant` tax ID claim and checks that a weaker conflicting write is marked `contradicted`.

## 11. Drift and consistency gaps

- Deleting a brain entry has no mirror call. Its episode stays searchable ([actionMutations.ts:2410-2450](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/actionMutations.ts#L2410-L2450)). Archiving does propagate.
- Deleting a voice recording removes only the `pocket_recordings` row in this route ([index.ts:3803-3810](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3803-L3810)).
- Editing or disabling an `ai_memory` in the UI has no claim mirror call. Backfill is the repair path.
- Backfill preserves orphans.
- A rule without `dedupe_key` gets a hash-based claim ID live and an ID-based one on backfill, producing two claims ([memory.ts:1322](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L1322)).

## 12. Command lookup

All commands are from `dashboard/`. None were executed for this note.

| Purpose | Command |
|---|---|
| Ingest | `bun run server/ingest_cli.ts --ingest payload.json` |
| Agent state | `server/ingest_cli.ts --state \| --state-full \| --audit-snapshot` |
| Refresh | `server/ingest_cli.ts --refresh-crypto` (network). `server/memory_cli.ts --backfill`, `--sync-vault`, `--harvest-conversations` |
| Read | `memory_cli.ts --search q [--as-of d --include-superseded]`, `--dossier`, `--episode`, `--claims`, `--life-map`, `--partitions`, `--lint` |
| Write | `memory_cli.ts --consolidate file`, `--lexicon-add file` |
| Test | `bun test` ([package.json:6-12](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/package.json#L6-L12)). `bun run server/memory_eval.ts` (temp directory). Full check in [AGENTS.md:11](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/AGENTS.md?plain=1#L11) |

- CLIs open the configured live databases and seed on start ([ingest_cli.ts:8-11](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest_cli.ts#L8-L11), [memory_cli.ts:31-35](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory_cli.ts#L31-L35)). Even read commands can write. Path variables determine which files they open.
- `runAgentIngest` accepts `memDb: null` to skip mirroring. An injected memory DB suppresses vault writes unless a directory is given ([ingest.ts:1434-1441](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1434-L1441)).
- Demo mode returns empty results for unhandled memory routes ([showcaseSandbox.ts:2374-2376](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2374-L2376)).
