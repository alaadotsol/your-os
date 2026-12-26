# AGENTS.md: YourOS

Local-first personal operating system built with Bun, SQLite WAL + FTS5, React 19, Tailwind v4, and Motion. Scoped around five daily pillars — **Command Center & Life Radar**, **Playbook & Tailored Insights** (`life_insights`), **Second Brain & Vectorless Memory Spine** (`brain_entries` + `data/memory.db` + `data/vault/`), **Work Pulse & Lab Pulse** (`work_signals` + local repos/services), and a collapsible **Finance Suite** — designed to **adapt continuously to its owner the more data they feed it and the more they use it**.

## Architecture & Runtime

- **Operational & Memory Databases:** Local SQLite in WAL mode at `data/console.db` (schema in `dashboard/server/db.ts`, adaptive profile & onboarding state in `dashboard/server/profile.ts`) paired with a **100% vectorless long-term memory spine** at `data/memory.db` (`dashboard/server/memory.ts`, CLI at `dashboard/server/memory_cli.ts`, mirrored Obsidian-compatible vault at `data/vault/`, full spec in `docs/LONG_TERM_MEMORY_ARCHITECTURE.md`). Both `console.db` and `memory.db` are snapshotted atomically (`VACUUM INTO`) inside every post-quantum encrypted backup (`dashboard/server/backup.ts`).
- **Backend + Static Host:** Single Bun server (`dashboard/server/index.ts`, HTTP/2 `h2c` on `127.0.0.1:4310`) serving `/api/*` and the compiled React/Vite bundle (`dashboard/dist/`).
- **HTTPS, HTTP/3 (QUIC) & HTTP/2 Edge (Optional):** Caddy v2.11+ (`macos/Caddyfile`, LaunchAgent `com.youros.console.edge`) binds `:443` TCP+UDP (HTTP/3 QUIC + HTTP/2 ALPN + TLS 1.3) and proxies over loopback `h2c://127.0.0.1:4310` to Bun.
- **Auth & Adaptive Profile:** Master password stored as an Argon2id hash in `app_settings` (`HttpOnly; Secure; SameSite=Lax` sessions in `sessions` table, optional Touch ID / WebAuthn passkeys). Automated agents authenticate with `Authorization: Bearer <AGENT_API_KEY>`. User identity, OS name, entities, and enabled pillars live in `app_settings` (`user_profile_json`) via `GET/PUT /api/profile` and `POST /api/onboarding/complete`.
- **Build & Verify:** Run `cd dashboard && bunx tsc --noEmit && bun run build && bun test` to verify changes. On macOS with LaunchAgents installed, run `cd dashboard && bun run daemon:update` to rebuild and restart cleanly.

## Adaptive Sync, Right-Click Comments & Permanent AI Memory

Automated multi-subagent sync follows the anti-context-rot protocol in `docs/AI_SYNC_ARCHITECTURE.md`:

- **Idempotency:** Always supply stable `external_key` on transactions, `id` on subscriptions, `item_key` on balance updates, and `dedupe_key` on tasks, compliance events, `insights`, `brain_entries`, `life_radar`, and `work_signals` so repeated runs upsert cleanly without duplicates.
- **Right-Click UI Comments & Permanent AI Rules:** Users can `Ctrl + Right-Click` any element in YourOS to leave a comment (`ui_comments`). Checking `remember_forever` promotes the decision into `ai_memories` once resolved via `ingest_cli.ts --ingest` (`resolve_comments: [{ id, resolution, memory_rule, memory_domain }]`).
- **Automatic UI Comment Check:** `.agents/hooks.json` runs `.agents/hooks/check_ui_comments.py` before agent turns to surface open `ui_comments` and active `ai_memories`. Always respect active `ai_memories` and clear handled comments cleanly.
- **Dynamic User Context:** Never hardcode personal names, emails, company names, or locations in prompts or components. Always read from `getUserProfile(db)` / `buildProfilePromptContext(db)` on the server and `getPersonaLabels(isShowcase, payload.user_profile)` on the client.

## Entity Model & Financial Conventions

- **Configurable Entities:** `personal`, `primary_company`, `secondary_company`, and `employer_org` (display names come dynamically from the user's onboarding profile).
- **Employer-Paid Tools:** Keep employer-paid subscriptions tagged `billed_to_user = 0` (`entity = 'employer_org'`) so personal burn stays accurate.
- **Pass-Through Accounting:** Flag pass-through contractor inflows/payouts with `pt = 1` so the pass-through toggle cleanly isolates owner-only economics.
- **Refund Netting:** Map merchant refunds back to their original spend `cat`, `sub`, and `m`; keep `netRefunds: true` by default.

## UI & Design Standards

Style tokens live in `dashboard/src/index.css` and `dashboard/src/lib/themes.ts`:

- **Theme:** Modern dev-console aesthetic inspired by Railway, PlanetScale, and PostHog — carbon neutral dark surfaces (`#0F0F11` canvas, `#141417` sidebar, `#18181C` cards, `#27272E` crisp 1px borders), high-contrast active controls, and selective Railway Violet (`#A855F7`) accent across 8 switchable themes.
- **Typography:** `Geist` (`font-weight: 500–700`) for UI, headings, and `tabular-nums` financial figures; `Geist Mono` (`font-code`) for API keys, snippets, and technical IDs.
- **Semantic Color Discipline:** Coral red (`#F43F5E` / `#FB7185`) for spend, burn, outflows, and liabilities; emerald (`#22C55E`) strictly for income, positive gains, refunds, and savings; violet (`#A855F7`) for brand/entities; warm amber (`#F59E0B`) for warnings/reviews.
- **Anti-Slop UI Craft:**
  - No decorative monospace eyebrows (`01 // OVERVIEW`), no gradients/glows/aurora blobs, no card inception, and zero emojis in UI controls or headings.
  - No fake telemetry or pulsing status pills (`ACTIVE`, `LIVE`, `SYNCED`) for normal steady states; reserve badges strictly for actionable or in-flight states.
  - Plain, literal copy without marketing buzzwords or leaked internal storage/engine jargon.

## Security & Workspace Hygiene

- Keep `data/`, `certs/`, `raw/`, `processed/`, `*.db*`, `*.pem`, `*.key`, `*.enc`, and `.env*` strictly private and uncommitted.
- Never embed real personal data into client JS bundles — all private workspace data loads only after authentication via `/api/console/bootstrap`.
- Never bind the unencrypted backend on `0.0.0.0`; bind `127.0.0.1` behind HTTPS.
