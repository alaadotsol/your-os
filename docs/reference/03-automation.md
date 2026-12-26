[Reference index](README.md) · [Next · Memory](04-memory.md)

# 03 · Automation, agents and restarts

The timers, defaults and failure paths below come from source at `8f402ad`. “Realtime Cortex” here is YourOS’s own event processor.

## Process model

There is no central job system. Work is spread over macOS LaunchAgents, in-process timers inside the Bun server, in-memory queues, and child processes running the Antigravity CLI (`agy`).

| Runner | Trigger and timing |
| --- | --- |
| Bun server | LaunchAgent with `KeepAlive`. `RunAtLoad` defaults to true and an existing false value is preserved [install.sh:146-152](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/install.sh#L146-L152) [install.sh:203-242](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/install.sh#L203-L242) |
| Encrypted backup | Separate one-shot, daily 03:30 [install.sh:319-355](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/install.sh#L319-L355) |
| Pocket/audio sync | Separate one-shot, every 300 s [install.sh:360-392](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/install.sh#L360-L392). `--auto` honours `auto_sync_enabled` [pocket_cli.ts:46-53](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/pocket_cli.ts#L46-L53) |
| Error healer watchdog | Separate `--tick` process, at load and every 60 s [install.sh:397-430](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/install.sh#L397-L430) |

The server registers the AI task runner at module load [index.ts:914-921](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L914-L921). The remaining jobs below are wired through a deferred `setTimeout(..., 0)` block after boot [index.ts:5650-5693](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5650-L5693).

| In-process job | Timing |
| --- | --- |
| Live watchers (external DB writes, builds, T3 changes) | File events plus a 1 s tick that idles without SSE clients [index.ts:5601-5629](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5601-L5629) |
| Snooze expiry / home-network probe | 60 s / 5 s [index.ts:5631-5648](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5631-L5648) |
| T3 status summary | 8 s after boot if stale, then every 30 min [t3code.ts:1061-1086](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/t3code.ts#L1061-L1086) |
| Calendar queue poll | Immediately, then every 12 s [calendarSync.ts:1470-1481](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/calendarSync.ts#L1470-L1481) |
| Error tracker | Scan after 5 s, then every 45 s by default [errorTracker.ts:3157-3187](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L3157-L3187) |
| GitHub / Slack / Datadog polls | First at 5 / 10 / 15 s. Then 30 (configurable) / 60 / 90 s [realtimeStreams.ts:902-933](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeStreams.ts#L902-L933) |
| Wake/boot catch-up | On boot, and when a 5 s timer sees a gap over 65 s [realtimeCortex.ts:1440-1457](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L1440-L1457) |

Recording hooks, WhatsApp relay, autopilot hooks and Cortex hooks are also attached here [index.ts:5696-5866](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5696-L5866). **Autopilot has no periodic timer.** It is event- or request-driven.

## Manual, API and CLI entry points

| Action | Entry |
| --- | --- |
| Background research task | `POST /api/ai-tasks/run` [index.ts:4144-4183](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4144-L4183). Web clipper `analyze_now` [index.ts:3134-3150](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3134-L3150) |
| Autopilot evaluate / sweep / config | [index.ts:4458-4475](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4458-L4475) |
| Autopilot execute, cancel, revert, feedback | [index.ts:4541-4573](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4541-L4573) |
| Autopilot CLI | Posts to the running server, or runs in its own process if that fails [autopilot_cli.ts:91-118](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot_cli.ts#L91-L118) |
| Healer scan / single tick | `/api/errors/scan` [index.ts:2896-2905](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2896-L2905). `--tick`, `--loop`, `--heal`, `--revert` CLI [error_healer_cli.ts:15-80](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/error_healer_cli.ts#L15-L80) |
| Cortex catch-up | `/api/cortex/catchup` [index.ts:4667-4670](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4667-L4670). Wake notice on a loopback route [index.ts:973-982](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L973-L982) |
| Email sync | `/api/agent/email-sync/run` [index.ts:5055-5063](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5055-L5063). CLI waits up to 5 min [email_sync_cli.ts:22-48](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/email_sync_cli.ts#L22-L48) |
| T3 summary refresh | [index.ts:5043-5048](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5043-L5048) |
| Structured ingest | `POST /api/agent/ingest` [index.ts:2496-2526](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2496-L2526), or `ingest_cli.ts --ingest` |

## Background AI tasks

The server hands these jobs to the `agy` executable. T3 has a separate status reader.

1. The runner inserts a row into `ai_item_tasks` as `running` or `queued`. At most three run at once. The queue is in memory [aiTaskRunner.ts:17-19](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/aiTaskRunner.ts#L17-L19) [aiTaskRunner.ts:349-394](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/aiTaskRunner.ts#L349-L394).
2. `agy` is spawned with a JSON schema, a 180 s print timeout and a 210 s kill timer [aiTaskRunner.ts:487-548](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/aiTaskRunner.ts#L487-L548). Its settings allow web/docs tools, add repo reads for `codebase` scope, and deny writes, commit and push [aiTaskRunner.ts:223-254](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/aiTaskRunner.ts#L223-L254).
3. The structured response is stored as `result_json` and `result_markdown`, with conversation ID, usage, duration and `unread=1`, then pushed over SSE [aiTaskRunner.ts:580-653](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/aiTaskRunner.ts#L580-L653).
4. Missing output or a spawn error gives `failed` [aiTaskRunner.ts:567-625](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/aiTaskRunner.ts#L567-L625). Cancel kills the child [aiTaskRunner.ts:425-447](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/aiTaskRunner.ts#L425-L447). Retry clears the old result and re-derives tool scope from the action kind [aiTaskRunner.ts:396-423](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/aiTaskRunner.ts#L396-L423).
5. On boot, every `queued` or `running` task becomes `failed`. Nothing resumes [aiTaskRunner.ts:314-330](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/aiTaskRunner.ts#L314-L330).

"Read-only" rests on the prompt and `agy` permission settings. The runner does not diff the workspace.

**Example.** A clip saved with `analyze_now` launches "Distill takeaways & relevance" with web tools [index.ts:3134-3150](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3134-L3150). The row moves to `completed` with an artifact. The result stays attached to the clip’s `item_key`. The runner does not apply it anywhere else.

## Autopilot (self-building)

### Triggers
- A processed recording, inside the server process, is sent to Cortex and also directly to autopilot [index.ts:5737-5779](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5737-L5779).
- Realtime Cortex layer 2 and layer 3 results can emit build candidates [realtimeCortex.ts:1134-1144](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L1134-L1144) [realtimeCortex.ts:850-871](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L850-L871).
- API, CLI, and a manual sweep of the last 7 days of recordings [autopilot.ts:2314-2388](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L2314-L2388).
- The sweep also launches up to two "anticipation" research briefs through the task runner [autopilot.ts:2390-2456](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L2390-L2456).

The 5-minute Pocket process registers no recording hook (the only registration found is in the server). Recordings it processes therefore appear not to reach autopilot until a sweep or manual call. This is an inference from the wiring [pocket.ts:2644](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/pocket.ts#L2644) [index.ts:5737](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5737).

### Gates
The shipped defaults enable execution and auto-deploy, turn off approval-first mode, set the confidence threshold to 0.78 and cap builds at five per day [autopilot.ts:136-146](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L136-L146).

1. Source switches, then a unique `dedupe_key`. `force_execute` bypasses both [autopilot.ts:1234-1265](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1234-L1265).
2. A first-pass decision model, then a Gemini JSON verdict, with a regex heuristic as fallback [autopilot.ts:1267-1320](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1267-L1320). Context includes standing rules, recent builds and their feedback [autopilot.ts:772-831](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L772-L831).
3. `execute_now` is downgraded to `propose_only` for approval mode, low confidence, high risk, daily cap or a feedback conflict [autopilot.ts:1322-1344](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1322-L1344).

### Execution and result
- Builds are serialized in an in-memory queue [autopilot.ts:1566-1589](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1566-L1589).
- Files under `dashboard`, `macos`, `docs` and `whatsapp-bridge` are fingerprinted. Only files up to 512 KB are backed up [autopilot.ts:166](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L166) [autopilot.ts:631-665](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L631-L665).
- `agy` runs in `accept-edits` mode with write access and a command deny list [autopilot.ts:1591-1625](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1591-L1625) [autopilot.ts:1738-1771](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1738-L1771).
- Verification runs `tsc`, the Vite build and three eval scripts, with one repair turn on failure [autopilot.ts:1692-1715](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1692-L1715) [autopilot.ts:1878-1903](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1878-L1903). Continued failure restores the snapshot and records `rolled_back` [autopilot.ts:1907-1955](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1907-L1955).
- Success records files and checks, closes the linked evolution/insight item, and restarts the server if server files changed and auto-deploy is on [autopilot.ts:1958-2038](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1958-L2038).
- Owner revert restores the snapshot [autopilot.ts:2045](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L2045). Feedback can become a standing rule [autopilot.ts:2134](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L2134).
- On boot, `evaluating`, `queued`, `running` and `verifying` rows become `failed` [autopilot.ts:359-369](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L359-L369). Interrupted edits are not restored by this recovery.

### Limits visible in code
- The success path never checks whether the first agent turn succeeded. A failed turn with no file changes can still pass verification and be marked `completed` [autopilot.ts:1855-1907](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1855-L1907).
- `auto_deploy_verified=false` suppresses the restart, but edits are already in the working tree and Vite has already rebuilt the frontend [autopilot.ts:1692-1706](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1692-L1706) [autopilot.ts:1961](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1961).
- Files outside the four snapshot roots are not tracked.

**Example.** A voice note processed inside the server asks for a dashboard fix. If the verdict clears all gates, the build moves from `queued` to `running`, `verifying` and possibly `completed`. A verified backend edit can trigger a restart. With approval-first on, it stops at `proposed` until `/builds/:id/execute`.

## Error self-healing

**Capture.** Frontend reports arrive at `/api/errors/ingest` [index.ts:2817](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2817). Server request errors and uncaught exceptions are captured [index.ts:5338](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5338) [errorTracker.ts:3162-3177](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L3162-L3177). Each scan probes services and reads new log chunks [errorTracker.ts:1757-1890](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L1757-L1890). Issues are fingerprinted and persisted in SQLite. An eligible open one wakes the healer after 4 s [errorTracker.ts:620](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L620) [errorTracker.ts:3140-3146](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L3140-L3146).

**Selection and gates.** Severity of at least `error`, three attempts, 6/hour and 24/day, 15-minute base cooldown [errorTracker.ts:63-77](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L63-L77). Cooldown doubles, capped at 240 minutes [errorTracker.ts:2368-2371](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L2368-L2371). Automatic healing skips while an autopilot build is active [errorTracker.ts:2551-2566](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L2551-L2566). A decision model may defer transient or credential problems [errorTracker.ts:2568-2607](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L2568-L2607). In that block, the `needs_human_config` notification calls `onNotificationHook`, for which no declaration was found. Static reading suggests it would throw after the cooldown is saved [errorTracker.ts:2588-2601](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L2588-L2601).

**Repair.** A first-attempt `service_down` issue tries a LaunchAgent restart [errorTracker.ts:2619-2708](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L2619-L2708). Other repairs use a snapshot, an `agy` edit, scoped checks and one repair turn. On failure the runner rolls back. Exhausted retries lead to `escalated` [errorTracker.ts:2717-2850](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L2717-L2850). The out-of-process watchdog also health-checks a server restart and rolls back if it fails [errorTracker.ts:2870-2905](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L2870-L2905). The in-process path schedules a detached restart without that check.

**State.** `error_issues`, `error_events` and `error_heal_runs` hold status, attempts, cooldown, conversation ID and snapshot path [errorTracker.ts:204-285](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L204-L285). A PID lock file with a 15-minute staleness limit coordinates server and watchdog [errorTracker.ts:1125-1171](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L1125-L1171). It checks and writes in separate steps. Autopilot does not take this lock. Recovery marks orphaned runs `failed` and reopens issues unless another process owns the lock [errorTracker.ts:3081-3098](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L3081-L3098).

A passing check after a successful agent turn that changed nothing is still recorded as `healed` [errorTracker.ts:2793](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L2793) [errorTracker.ts:2929-2957](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/errorTracker.ts#L2929-L2957). A `healed` result alone cannot confirm that someone reproduced the original error and verified its absence.

## Cortex events and catch-up

Events are unique by `event_key` in `realtime_events`, with per-source cursors [realtimeCortex.ts:240](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L240) [realtimeCortex.ts:470](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L470). Cortex is enabled and not in shadow mode by default [realtimeCortex.ts:125-145](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L125-L145). Deterministic handlers run first. Model layers can call `runAgentIngest`, queue calendar events, emit build candidates, or batch a heavier synthesis with a CLI fallback [realtimeCortex.ts:781-890](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L781-L890).

On boot or wake, a row in `cortex_wake_events` moves `buffering → waiting_network → syncing → completed` (or `offline_timeout`/`error`). It pulls WhatsApp, Pocket, crypto, GitHub, Slack and Datadog [realtimeCortex.ts:1236-1430](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L1236-L1430). It may also queue the email bridge, depending on sleep length or last successful run [realtimeCortex.ts:1381-1398](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L1381-L1398). Source failures are mostly swallowed, so `completed` does not mean every source succeeded.

Calendar candidates are persisted in `calendar_auto_events`. The server polls queued rows and requeues `syncing` rows it considers more than five minutes old [calendarSync.ts:1442-1468](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/calendarSync.ts#L1442-L1468).

## T3 Code

**Observation only.** The server opens T3's `statev2.sqlite` read-only to show tasks, plans, pending requests and PRs [t3code.ts:22](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/t3code.ts#L22) [t3code.ts:209-245](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/t3code.ts#L209-L245). The inspected code has no path that sends work to T3, resumes a thread, or reads a T3 result back into a YourOS task.

The scheduled summary checks for changed state every 30 minutes and runs `agy` with tools denied when the signature changes [t3code.ts:859-898](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/t3code.ts#L859-L898) [t3code.ts:960-975](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/t3code.ts#L960-L975). The summary is saved in `app_settings` and broadcast [t3code.ts:734](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/t3code.ts#L734). Errors fall back to the previous or a deterministic summary.

## Which sync steps have a scheduler?

The document proposes a recurring sync, for example every five hours. A state export feeds parallel harvesters, followed by coordination, ingestion and an independent audit [AI_SYNC_ARCHITECTURE.md:3](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/docs/AI_SYNC_ARCHITECTURE.md?plain=1#L3) [AI_SYNC_ARCHITECTURE.md:36-103](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/docs/AI_SYNC_ARCHITECTURE.md?plain=1#L36-L103). It also describes nightly consolidation and a weekly audit [AI_SYNC_ARCHITECTURE.md:105-118](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/docs/AI_SYNC_ARCHITECTURE.md?plain=1#L105-L118).

| Piece | Found in the repo |
| --- | --- |
| Stage 0 state export and ingest CLI | `--state`, `--ingest` |
| Ingest engine, run log, dedupe, comment resolution | A DB transaction [ingest.ts:1601](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1601), `agent_runs` [ingest.ts:1273-1294](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1273-L1294) |
| Stages 1–3 coordination | Instructions for an external agent. No orchestrator code found |
| 5-hour, nightly, weekly schedules | No installer entry or timer found |
| On-demand email sync | Request/status files only. Consumer is external |

The hook script recognizes a five-hour sync prompt prefix, which indicates the author expects an external automation [check_ui_comments.py:44-51](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/.agents/hooks/check_ui_comments.py#L44-L51). Its definition is not in this repository.

### Email bridge handoff
1. The trigger requires an `email_sync_bridge.json` heartbeat younger than 35 s [email_sync.ts:27](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/email_sync.ts#L27) [email_sync.ts:181-194](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/email_sync.ts#L181-L194). Nothing found in the repo writes that file.
2. It writes `email_sync_status.json` (`queued`) and `email_sync_request.json`, with a baseline run ID [email_sync.ts:207-229](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/email_sync.ts#L207-L229).
3. An external Antigravity automation is expected to consume the request and ingest results.
4. Completion is inferred when **any** `agent_runs` row newer than the baseline appears [email_sync.ts:128-152](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/email_sync.ts#L128-L152). It is not correlated by request ID, and Cortex ingests also create runs, so an unrelated ingest could satisfy it.
5. A queued request with an offline bridge becomes `error` after 20 s [email_sync.ts:153-158](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/email_sync.ts#L153-L158).

**Example.** A user clicks sync. Without the external automation, the API returns 503. With it, the UI shows `queued` until an ingest row arrives, then `completed` or `error` with that run's counts.

## Persisted checkpoints and restart behaviour

| Work | Durable state | After restart |
| --- | --- | --- |
| AI task | `ai_item_tasks` | Marked failed. Manual retry |
| Autopilot | `autonomous_builds`, snapshot manifest | Marked failed. Manual relaunch |
| Healing | `error_*` tables, lock, log offsets, snapshots | Run failed, issue reopened |
| Calendar | `calendar_auto_events` | Queued rows polled again |
| T3 summary | `app_settings` | Reused. Refreshed if stale |
| Email sync | two JSON files, `agent_runs` | Re-read on next status check |

None of the agent runners resumes a partially completed conversation after a restart.
