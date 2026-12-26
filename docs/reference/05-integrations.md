[Reference index](README.md) · [Next · Finance and work](06-domains.md)

# 05 · Integrations and data paths

The table distinguishes triggers implemented in the release from services the operator supplies. “Automatic” assumes the relevant process is running and the necessary account, configuration and permissions are present.

## At a glance

| Integration | What starts it | Status in this repo | Needs |
| --- | --- | --- | --- |
| WhatsApp text | Go bridge event, relayed over SSE | Automatic | Go binary, device pairing |
| WhatsApp voice | Bridge downloads audio | Automatic | Speech-to-text (STT) key |
| Telegram stream | Telethon daemon | Manual startup | API id/hash, login |
| GitHub | 30 s poll | Automatic, on by default | `gh` token or `GITHUB_TOKEN` |
| Slack | 60 s poll | Automatic once configured | Composio key and Slack connection |
| Datadog | 90 s poll | Automatic if binary exists | `pup` at a Homebrew path |
| Hyperliquid | WebSocket | Off by default | Wallet address |
| Other webhooks | Inbound POST | Receiver only | Tunnel and provider setup |
| Gmail pull | Manual or wake request file | Executor not shipped | Antigravity automation |
| Google Calendar writes | Extracted event queue | Automatic when confident | `agy` and `gcalendar` CLIs |
| HeyPocket | Webhook, 5-minute agent | Wired, with a hook gap | HeyPocket and STT keys |
| Mac audio | Menu bar recorder | Wired | macOS app, STT key |
| Raycast clip | User submits form | Manual capture | Raycast, agent API key |
| X, Discord | None / webhook only | Config or normalizer only | External producer |

## 1. The shared realtime pipeline

Most live sources become one normalized event and pass through [`ingestRealtimeEvent`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L470-L520).

**Buffering.** WhatsApp, Telegram, Slack and Discord bursts are merged for 20 s, capped at 45 s. Mentions, voice notes and urgent keywords skip the wait. The Slack poller also skips it for DMs.

**Storage.** Events are inserted into [`realtime_events`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L550-L603) in `console.db`, deduplicated by a unique event key.

**Verbatim copy.** The worker copies the event into `memory.db` [before filtering](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L697-L723). Datadog, Better Stack and Hyperliquid are excluded.

**Processing** ([worker](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L908-L983)).

- Layer 0 is code only. It [drops](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeParsers.ts#L159-L219) out-of-scope work noise and some newsletters, and maps structured events or receipts directly into records.
- Layer 1 is a [decision model](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L985-L1058) using Google `gemini-decision-2`, with OpenRouter or TypeSafe as alternatives. It drops confident noise and can auto-clear open items. Recordings, clips and some chats [bypass it](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeParsers.ts#L98-L130).
- Layer 2 [extracts records](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L1060-L1146) with `gemini-helium` over Google's REST API. Without a Gemini key the event ends in `error`.
- Layer 3 [batches escalations](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L816-L906) to `gemini-4-neon`, falling back to a local [`agy` CLI run](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeModels.ts#L2070-L2085).

Results go through `runAgentIngest` into the console tables, then [SSE hooks](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5696-L5715) refresh the UI. The status and config UI is the [Realtime Cortex panel](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/components/IntegrationsTab.tsx#L855-L880) in Integrations.

The default config has Realtime Cortex [enabled and not in shadow mode](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L125-L145). Eligible events can reach cloud models and mutate records once a key and source are configured. Deterministic receipt handling can run before the AI switch.

### Limits visible in code

- Chat buffers and the work queue live in process memory. I found no startup path that re-enqueues rows left `queued` after a restart.
- A chat message dropped before buffering is saved to `realtime_events` but never queued. It gets no `memory.db` copy, despite the "archive before filtering" intent.

## 2. WhatsApp

### Bridge and archive

The Go service uses `whatsmeow` and listens on `127.0.0.1:4312`. The [installer](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/install.sh#L435-L485) builds it when Go is available and runs it as a LaunchAgent. Two account slots are pre-seeded, paired by QR or phone code.

Live and history-sync messages go to `data/whatsapp/archive.db`, with a [messages table](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/store/archive.go#L220-L260) and FTS index. It exposes bearer-token [HTTP routes and an event stream](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L65-L80). It [sets presence unavailable](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/bridge/manager.go#L1085-L1092).

The [WhatsApp MCP](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/tools/whatsapp_mcp.py#L36-L72) opens the archive read-only for chat lists, digests and search. It ingests nothing.

### Text path

Phone message → [bridge archive and `message_received`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/bridge/manager.go#L1385-L1535) → [Bun SSE relay](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5813-L5850) → Cortex → tasks, radar, calendar candidates → UI.

A reply such as “4pm works” can be enriched with recent thread messages before the model sees it, then may queue a calendar event.

A `block` policy stops the broadcast, but the message is still archived. The relay does not send the chat's muted or archived flags, so the Layer 0 muted-chat drop cannot fire for live text. An explicit `mute` AI policy still does.

### Voice path

Audio is [downloaded](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/bridge/manager.go#L1485-L1500) (live, or history under seven days old) → `voice_note_ready` → [transcription queue](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/whatsapp_voice.ts#L192-L336) → transcript written back to the bridge, memory and voiceprint training → Cortex as `voice_note`.

Voice transcription is on by default, includes groups and skips muted chats. It needs an AssemblyAI or ElevenLabs key. These notes deliberately skip the Brain entry.

### Catch-up gap

On wake, Bun requests [`/messages?limit=40&since=…`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L1301-L1350) with no chat. The bridge [requires `chat_jid`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L292-L318) and does not read `since`. By inspection this returns HTTP 400, so missed text stays in the archive but is not replayed into Cortex. Pending voice notes are recovered separately.

## 3. Telegram

The daemon and MCP are independent Telethon clients sharing `~/.youros/telegram.session`, created by `telegram_login.py`.

- **Daemon.** [new-message handler](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/tools/telegram_daemon.py#L189-L245) → loopback [`/api/internal/stream-event`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1281-L1312) with a local token → Cortex.
- **MCP.** [on-demand tools](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/tools/telegram_mcp.py#L106-L200) for chats, digests, messages and search. It writes nothing into YourOS.

The daemon forwards text only, so media without captions and voice notes are ignored. It excludes Saved Messages, service chat 777000 and broadcast channels. It has no backfill, and failed POSTs are not retried. The macOS installer creates no LaunchAgent for it, so persistence is up to the user.

## 4. Work signals

All three pollers start with the server ([startup](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeStreams.ts#L902-L945)) and rerun on wake. Each keeps a cursor, and records surface in [Work Pulse](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/App.tsx#L2748-L2765).

- **GitHub.** [conditional poll of participating notifications](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeStreams.ts#L157-L250), with the latest comment or PR body fetched and repo scope applied. A review request becomes a structured event.
- **Slack.** [three search queries through Composio's proxy](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeStreams.ts#L378-L450) for DMs, mentions and other messages, plus thread context. Each query samples up to twelve results.
- **Datadog.** [`pup monitors list`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeStreams.ts#L521-L610) surfaces Alert/Warn monitors and emits recovery events for open signals.
- **Manual or external.** [`/api/work/ingest`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3920-L3945) writes signals directly, bypassing Cortex.

**Webhooks.** Composio, Datadog, Better Stack, Helius, 17TRACK, GitHub and custom payloads are [authenticated](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1383-L1408) and [normalized](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeStreams.ts#L646-L720). Provider-side trigger registration happens outside the repository. The optional [Cloudflare tunnel](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/setup-pocket-tunnel.sh#L80-L105) exposes only webhook paths.

**Hyperliquid** has a [read-only socket](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeStreams.ts#L51-L75), off until a wallet is set. **X** has `x_poll_*` config fields but I found no poller.

## 5. Email, calendar and Composio

### Composio

Composio is a hosted service reached at [`connect.composio.dev/mcp`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/composio.ts#L5-L45). The UI can [connect and disconnect apps](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/composio.ts#L297-L345). A connection does not by itself import data. The only scheduled [proxy](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/composio.ts#L365-L400) consumer I found is Slack. Gmail, Calendar or Discord data arrives this way only if a Composio trigger posts to the webhook.

### Gmail requests and their external consumer

UI or menu bar → [`triggerEmailSync`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/email_sync.ts#L181-L236) → `data/email_sync_request.json` → external Antigravity automation → ingest → a new `agent_runs` row marks completion.

The server requires a fresh heartbeat in `email_sync_bridge.json`. Nothing in the repo writes that file or ships the automation. Without it, the request is refused as "bridge offline". Wake catch-up [calls the same function](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L1381-L1400), so it has the same dependency.

The periodic multi-agent harvest in [`AI_SYNC_ARCHITECTURE.md`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/docs/AI_SYNC_ARCHITECTURE.md?plain=1#L38-L50) is likewise a prompt blueprint for an external agent. Its output enters through [`/api/agent/ingest`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2496-L2528) or `ingest_cli.ts`. Statement PDFs and bank data depend on that route.

### Calendar

Candidates come from Layer 2 `calendar_events`, external ingest, or pasted text sent to [`/api/calendar-sync/extract`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4596-L4636).

Candidates are [deduplicated, gated and stored](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/calendarSync.ts#L1295-L1420) in `calendar_auto_events`. The [default](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/calendarSync.ts#L208-L235) is `auto_confident`. Confirmed, non-cancellation candidates at 0.82 or above can enter the queue without manual review. Other eligible candidates wait in the Calendar panel. The [decision branch](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/calendarSync.ts#L1355-L1365) also supports an explicit override and alternate review modes.

A [worker](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/calendarSync.ts#L1470-L1482) polls every twelve seconds. For queued work it launches [`agy`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/calendarSync.ts#L1602-L1700) with `--dangerously-skip-permissions` and prompt-directed `gcalendar` commands. The prompt asks the CLI agent to read live events, check for duplicates, then create or update as appropriate. Neither CLI is in the repo. Undo is [supported](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/calendarSync.ts#L1937-L1970).

## 6. Pocket and macOS audio

### Entry points

- HeyPocket [signed webhook](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1411-L1470) needs a secret and public tunnel.
- A [5-minute LaunchAgent](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/install.sh#L359-L392) running `pocket_cli.ts --sync --auto` polls the HeyPocket API, scans [`data/vault/inbox_audio/`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/pocket.ts#L3092-L3139), sweeps pending Mac files and retries pending WhatsApp voice.
- Manual [upload](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3593-L3625) or sync from the UI.
- The Mac recorder.

### Mac recorder

The menu bar app captures the microphone. Meeting mode adds system audio through a [Core Audio process tap](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/MeetingAudioRecorder.swift#L346-L420) (macOS 14.2+). Recording is started by the user by menu, hotkey or web command. Meeting-app detection only [labels the recording](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/MeetingAudioRecorder.swift#L1146-L1170).

On stop, the WAV in `mac_recordings/pending/` is [submitted](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/MeetingAudioRecorder.swift#L1372-L1405) to the loopback [ingest route](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1092-L1150). If the server is offline, the [sweep](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/pocket.ts#L3141-L3185) picks it up later.

**Possible overlap inferred from source.** The recorder writes directly into `pending/`, the sweep's only activity guard is a 2 s modification age, and [paused recording stops writing](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/MeetingAudioRecorder.swift#L1061). A long pause could let the sweep process and delete an active capture.

### Transcription path

[`processPocketRecording`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/pocket.ts#L1902-L1960).

1. Archive as Opus under `data/vault/audio/` (needs ffmpeg).
2. First-pass speech recognition uses [AssemblyAI](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/pocket.ts#L1226-L1290) by default, or [ElevenLabs](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/pocket.ts#L1375-L1400), primed with a lexicon.
3. Speaker matching with a local WeSpeaker ONNX model through a [Python worker](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/voiceprint.ts#L706-L712). The model and virtualenv under `data/` are not tracked.
4. In the optional second pass, [Gemini re-reads the audio chunks](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/pocket.ts#L1626-L1680) with the draft transcript.
5. Store in `pocket_recordings` and memory, plus vault Markdown and `brain_entries` (except WhatsApp voice). The Audio tab displays them.

**Hook gap.** The processed-recording hook that feeds Cortex and Autopilot is [registered only inside the server](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5737-L5790). The LaunchAgent is a separate CLI process that does not register it. Recordings handled there reach transcripts and Brain, but not realtime action extraction.

**Automation boundary.** Transcripts from the server hook also go to [Autopilot](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1218-L1245), which is [enabled by default](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L136-L142) and can judge speech as a feature request and launch a code-editing `agy` run. This includes meeting audio containing other speakers.

## 7. Raycast capture and direct entry

The user invokes the command. It [reads the active tab](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/raycast-youros/src/browser.ts#L114-L153) and selection by AppleScript, falling back to the clipboard URL. Saving [posts](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/raycast-youros/src/api.ts#L101-L117) to [`/api/brain/clip`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2977-L3060) with the agent key.

The server upserts `brain_entries` by URL, then in the background [fetches and extracts the page](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/webClipper.ts#L296-L370) and emits a [Cortex event](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3098-L3135). An optional checkbox starts an AI brief. The capture starts with the user’s command.

Other pipelines can post to [`/api/brain/ingest`](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3813-L3840), which writes records directly and does not run the realtime models.

## Bottom line

- WhatsApp live delivery, GitHub polling, clip enrichment after a manual save and in-server transcription have traceable producers and consumers.
- Slack and Datadog are real pollers that depend on outside tooling.
- The Telegram forwarder has no shipped supervisor.
- The release contains Gmail request and ingest contracts. The pull collector lives outside the repository.
- "Local-first" describes storage. Model processing, STT, Composio and page fetching leave the machine when configured.
