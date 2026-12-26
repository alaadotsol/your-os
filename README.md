# YourOS

**A local-first personal operating system that adapts to you the more data you feed it and the more you use it.**

YourOS unifies your daily life radar, tailored playbook, vectorless long-term Second Brain, work pulse, meeting audio, local services, and personal/business finances inside a single fast, private web console running on your own machine.

No cloud SaaS lock-in. No embedding/vector drift. Your data lives in local SQLite (`data/console.db` + `data/memory.db`) and a mirrored Obsidian-compatible Markdown vault (`data/vault/`), backed up with post-quantum hybrid encryption.

---

## Why YourOS Adapts Over Time

Most dashboards stay static after day one. YourOS is designed as a compounding feedback loop:

1. **Feed your real data streams** — Start with one stream (calendar, email, notes, or bank statements) and expand over time to WhatsApp, Telegram, Raycast web clips, Pocket/Mac audio recordings, GitHub, Slack, and Datadog. Every new feed unlocks cross-domain correlations across life, work, and money.
2. **Teach permanent rules anywhere with `Ctrl + Right-Click`** — Hold `Ctrl` and right-click any card, row, or UI element to leave a comment. Check **Remember forever** and YourOS promotes your decision into an active standing rule (`ai_memories`) enforced across every future sync.
3. **Triage actions train judgment** — Using Done-with-Note (`Ctrl + Click`), Snooze, Dismiss, and Pin records structured feedback (`user_actions`) and attention signals that sharpen what surfaces in Command Center and suppress noisy sources automatically.
4. **Vectorless long-term memory spine** — Instead of lossy embeddings, every clip, voice transcript, and decision is preserved verbatim in `data/memory.db` (SQLite FTS5 + bi-temporal provenance-gated claims + Two-Layer Markdown dossiers) so your OS compounds context over years with zero context rot.

---

## Included Pillars & Capabilities

- **Command Center** — Daily briefing, prioritized action queue, life & admin radar (visas, parcels, disputes, expiries), and proactive one-click AI background actions.
- **Playbook & Insights** — Tailored rules, fee-leak detection, opportunities, and reminders distilled across all your connected data.
- **Second Brain & 3D Brain Atlas** — Quick capture, web clipper, voice transcripts, vectorless FTS5 search, entity dossiers, and an interactive visual knowledge atlas.
- **Work Pulse & Lab Pulse** — Scoped work signals (Slack, GitHub, Datadog, Better Stack, vendor notices) filtered to the repos you own, paired with live local services and repo health.
- **Audio & Meetings** — Hardware recorder webhook/sync, macOS menu bar meeting recorder, diarized speaker voiceprints, and an auto-evolving ASR jargon lexicon.
- **Full Finance Suite** — Collapsible multi-entity ledger (`Personal`, `Primary Entity`, `Secondary Entity`, `Employer`), Sankey money flow, spend explorer, subscriptions & trial watchdog, net worth & wealth trajectory, trips & 183-day tax residency tracker, document vault, and interactive simulators.
- **Fluid Adaptive UI** — 8 switchable themes (Carbon, Serika Dark, Nord, Everforest, Gruvbox, Tokyo Night, Paper, Latte), `Cmd+K` global command palette, Privacy Mode (auto-disabled on trusted home networks), Undo/Redo action history, and Interactive Sandbox Mode.
- **Security & Local Infrastructure** — Argon2id master password, Touch ID / WebAuthn passkeys, Bearer Agent API key, post-quantum encrypted backups (`ML-KEM-1024 + ML-DSA-87 + AES-256-GCM`), optional Caddy HTTP/3 QUIC edge proxy, native macOS Swift menu bar app, Raycast Brain extension, Go read-only WhatsApp bridge, and Python Telegram daemon/MCP.

---

## Quick Start (5 Minutes)

### Prerequisites

- [Bun](https://bun.sh) v1.2+
- Optional: [Go](https://go.dev) 1.22+ (for the local WhatsApp bridge), Python 3.11+ (for Telegram MCP/daemon & PDF decryption), [Caddy](https://caddyserver.com) + `mkcert` (for local HTTPS/HTTP3).

### 1. Clone & Install

```bash
git clone https://github.com/alaadotsol/your-os.git
cd your-os/dashboard
bun install
```

### 2. Build & Start

```bash
bun run start
```

Open `http://127.0.0.1:4310` (or your configured HTTPS hostname if using Caddy).

### 3. Complete First-Run Onboarding

On first launch:
1. Create your **Master Password** (stored locally as an Argon2id hash) and copy your generated **Agent Sync API Key**.
2. Walk through the **5-step Onboarding Wizard**:
   - Name your OS (e.g., `AlexOS`, `SamOS`, `YourOS`) and preview themes live.
   - Configure your optional work organization, business entities, household/partner, and email accounts.
   - Pick your active pillars and planned data streams.
   - Choose **Interactive Sandbox** (immediately explore 24 months of realistic synthetic data, Sankey flows, 3D Brain Atlas, and simulators) or **Clean Private Workspace** (start fresh with your own data).

You can reopen **Personalize OS** anytime from the sidebar footer, or toggle **Demo / Showcase Mode** from the top header.

---

## Feeding Data Into YourOS

YourOS supports both direct UI capture and automated ingestion via local CLI or HTTP API (`Authorization: Bearer <YOUR_AGENT_API_KEY>`):

| Ingestion Path | Endpoint / Tool |
| --- | --- |
| Full multi-domain AI sync | `POST /api/agent/ingest` or `bun run dashboard/server/ingest_cli.ts --ingest payload.json` |
| Second Brain notes, transcripts & clips | `POST /api/brain/ingest` or `raycast-youros/` extension |
| Work signals (CI, alerts, PRs, Slack) | `POST /api/work/ingest` |
| Vectorless long-term memory CLI | `bun run dashboard/server/memory_cli.ts --search "<query>"` / `--life-map` / `--dossier` |
| Read-only WhatsApp archive bridge | `whatsapp-bridge/` (Go `whatsmeow`, `127.0.0.1:4312`) + `tools/whatsapp_mcp.py` |
| Read-only Telegram stream & MCP | `tools/telegram_login.py`, `tools/telegram_daemon.py`, `tools/telegram_mcp.py` |
| Encrypted PDF statement extraction | `dashboard/server/decrypt_pdf.py` |

See [`docs/AI_SYNC_ARCHITECTURE.md`](docs/AI_SYNC_ARCHITECTURE.md) for the full 4-stage anti-context-rot multi-subagent sync blueprint and [`docs/LONG_TERM_MEMORY_ARCHITECTURE.md`](docs/LONG_TERM_MEMORY_ARCHITECTURE.md) for the vectorless memory spine design.

---

## Optional macOS Daemon, Menu Bar App & HTTPS Edge

On macOS, you can run YourOS as a background `launchd` service with a native Swift menu bar app (including system + microphone meeting audio capture) and Caddy HTTP/3 + HTTP/2 TLS edge:

```bash
# Install LaunchAgents and compile /Applications/YourOS.app
cd dashboard
bun run daemon:install

# Rebuild frontend & restart backend + edge after code changes
bun run daemon:update

# Inspect status or logs
bun run daemon:status
bun run daemon:logs
```

---

## Development & Verification

```bash
cd dashboard

# Development server (Vite HMR)
bun run dev

# Type-check & production bundle
bunx tsc --noEmit && bun run build

# Run unit test suite
bun test
```

---

## Repository Structure

**[Explore the implementation guide](docs/reference/README.md)** to see how a message becomes a task, how feedback becomes a rule, and which jobs run automatically. The [searchable index](docs/reference/index.html) also works offline. Download the HTML file and open it in a browser.

```text
your-os/
├── dashboard/
│   ├── server/          # Bun HTTP/2 server, SQLite schema, profile/onboarding, memory spine, ingest, realtime cortex, autopilot, PQ backups
│   ├── src/             # React 19 + Tailwind v4 + Motion UI, 3D Brain Atlas, Sankey, Simulators, OnboardingWizard
│   └── public/          # PWA manifest, icons, service worker
├── docs/                # AI Sync & Vectorless Long-Term Memory architecture blueprints
├── macos/               # Caddyfile, LaunchAgent install/manage scripts, native Swift Menu Bar & Meeting Audio Recorder
├── raycast-youros/      # Raycast extension for 1-keystroke web clipping into Second Brain
├── tools/               # Read-only Telegram MTProto daemon/MCP and WhatsApp MCP server
├── whatsapp-bridge/     # Local Go whatsmeow read-only multi-account archive bridge
└── .agents/             # Pre-invocation hook that surfaces open Ctrl+Right-Click UI comments to coding agents
```

---

## Privacy & Security Architecture

- **100% Local Data:** `data/`, `certs/`, `raw/`, `processed/`, `*.db`, `*.pem`, `*.key`, and `*.enc` are strictly gitignored. Never commit personal databases or credentials.
- **Auth & Sessions:** Master password hashed with Argon2id; sessions stored as SHA-512 digests (`HttpOnly; Secure; SameSite=Lax`) with IP rate limiting and optional WebAuthn / Touch ID passkeys.
- **Post-Quantum Encrypted Backups:** Atomic online SQLite `VACUUM INTO` snapshots of `console.db` and `memory.db` encrypted with `ML-KEM-1024 + ML-DSA-87 + AES-256-GCM`.
- **Safe Screen Sharing:** Server-enforced Showcase Sandbox isolates demo sessions so zero live SQLite records leave the server while Showcase Mode is active.

---

## License

MIT License — see [`LICENSE`](LICENSE).
