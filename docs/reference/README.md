# YourOS · Implementation reference

If you’re building your own personal OS, start with a workflow you care about. This guide traces how one implementation handles it, from the first user action or incoming event to the data stored and the result on screen. You can study those choices without installing YourOS or connecting any accounts.

**[Download the searchable guide](index.html)** using the download button on GitHub, then open the saved file in a browser. Press `/` to search. Try `ui_comments`, `calendar` or `runAgentIngest`. Search runs locally. The source links open GitHub. You can also read each chapter below.

This is a snapshot of [the initial public release](https://github.com/alaadotsol/your-os/tree/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7), pinned to [8f402ad](https://github.com/alaadotsol/your-os/commit/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7). **Realtime Cortex** is the name of YourOS’s event processor.

## Find an answer

| Question | Start with | First source to inspect |
| --- | --- | --- |
| Which steps run in the app and which need an external agent? | [00 · Documentation key](00-reading-key.md) | [Sync stages](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/docs/AI_SYNC_ARCHITECTURE.md#L15-L49) and [what the agent receives](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L2025-L2077) |
| What starts on a fresh machine? | [01 · Setup and onboarding](01-setup.md) | [Scripts](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/package.json#L5-L19) and [actual listeners](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5402-L5463) |
| What happens after a right-click comment? | [02 · Console, feedback and attention](02-console.md) | [Context capture](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/components/CommentOverlay.tsx) and [resolution and rule promotion](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1384-L1422) |
| What can start work, change code or restart a service? | [03 · Automation and recovery after restart](03-automation.md) | [Startup wiring](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5690-L5779) and [execution decision](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L1234-L1344) |
| What will be remembered after an edit or deletion? | [04 · Memory and retrieval](04-memory.md) | [Episode writer](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L369-L457) and [search path](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/memory.ts#L1667-L1823) |
| How do messages, recordings and calendar actions move? | [05 · Integrations](05-integrations.md) | [Pollers](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeStreams.ts#L902-L947) and [event handling](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L927-L980) |
| How does a bank record become a number on screen? | [06 · Finance, documents, work and local services](06-domains.md) | [Transaction input](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L189-L264) and [cash flow](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/financialLedger.ts#L408-L504) |
| Who can access the data, and which copies survive? | [07 · Security and recovery](07-security.md) | [Access checks](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1659-L1777) and [backup contents](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/backup.ts#L130-L179) |

## Source maps

- [File key](files.md) covers **all 192 tracked files** by directory, role and sample declarations.
- [Request map](routes.md) follows the **179 entries** in the main request map, **90** showcase entries and **12** Go bridge registrations. Entries group methods and action alternatives. These are dispatch references, so the counts include repeated paths in different contexts.
- [Storage map](tables.md) lists **52 distinct declared tables**, including full-text indexes, split between console (34), memory (12) and the WhatsApp archive (6). It links schema, migration and example query locations.
- [Configuration map](configuration.md) connects the sample environment and extra runtime flags to concrete readers.
- [Command key](commands.md) covers the eight server CLIs, package scripts, macOS controls, MCP tools and test programs.

## How the parts fit together

```text
Browser actions ─────────► Bun HTTP handlers ────► mutations ─────┐
                                                                │
Pollers and bridges ─────► event worker ─────────► shared ingest ─┤
                                                      ▲         ▼
External coordinator ────► structured batch ───────────┘     console.db
                                                               │   │
Browser ◄── notifications and live updates ◄── projections ────┘   │
                                                                   │
Recordings, clips and events ──► memory.db ◄── selected mirrors ────┘
                                     │
                                     └──► Markdown vault
```

**Start with the path that owns the change.** The [Bun process](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L651-L659) connects the UI to current state. The browser can [dispatch an action](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/itemTriage.ts#L438-L495) against that state immediately. The [event pipeline](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeCortex.ts#L470-L525) processes incoming signals. A scheduled agent can submit a [structured batch](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L38-L118) through a CLI or HTTP. These paths intersect at the operational database, but have different triggers, side effects and failure handling. The [memory mirror and calendar queue](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/ingest.ts#L1624-L1644) sit outside the main ingest transaction.

### Four distinctions worth keeping in view

1. **A comment can become a rule.** The [hook](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/.agents/hooks/check_ui_comments.py) surfaces feedback to a compatible agent. Changing a record and delivering a new UI require their own actions. The separate [Autopilot settings](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/autopilot.ts#L136-L146) allow code editing by default under certain conditions.
2. **T3 is an input.** [Local reads](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/t3code.ts#L209-L245) and [summaries](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/t3code.ts#L859-L898) power the thread view. The [background runner](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/aiTaskRunner.ts#L487-L548) invokes Antigravity’s `agy`. I found no T3 assignment or approval dispatcher.
3. **A recurring workflow can be documented without a scheduler.** The [installer](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/macos/install.sh#L319-L430) wires backup, audio sync and healing. The multi-agent harvest, audits and [email bridge consumer](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/email_sync.ts#L181-L229) depend on external automation.
4. **Local storage coexists with external processing.** [Model requests](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/realtimeModels.ts#L1465-L1555) can include personal context. [Backup mirroring](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/backup.ts#L186-L231) can copy archives to iCloud. Browser privacy controls, demo mode, credential access and archive encryption have different scopes.

## Evidence and limits

This guide follows source, configuration, test fixtures and upstream documentation at one commit. No upstream programs, hooks, tests or installers ran. No accounts, private databases or provider services were connected. Timings and thresholds describe defaults or named branches. Actual performance depends on the installation. Potential failure modes are code-reading observations and remain unconfirmed at runtime.

## Updating the reader

Edit the Markdown chapters or source maps, then run `python3 docs/reference/build_index.py` from the repository root with Python 3.9+ and Git. This rebuilds the offline reader and symbol search using the pinned commit in your local Git history. The Markdown maps and findings describe that revision and need a separate review when moving to another snapshot.
