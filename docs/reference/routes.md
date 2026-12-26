[Reference index](README.md) · [Files](files.md) · [Storage](tables.md) · [Commands](commands.md)

# HTTP request map

Each link opens a dispatcher branch at `8f402ad`. Search by path or by feature. The first tables follow Bun server order. The later ones cover showcase responses and the separate Go bridge. `:number` is numeric, `:id` is one path segment, `:key` is a variable suffix, braces group allowed alternatives and `*` marks a prefix handler. A method column groups applicable branches. A catch-all can return a stub or refusal.

Read [Security and recovery](07-security.md) for access rules. The group headings identify the dispatch stage. Individual handlers may check extra conditions. The browser client column gives an example source line with the same route pattern when one is easy to match. It can be a different method on the same resource. A dash leaves the caller unspecified.


## Before sign-in

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/health` | [L932](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L932) | — |
| GET, HEAD | `/api/certs/root-ca.crt` | [L950](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L950) | — |

## Native helpers and internal producers

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/menubar/summary` | [L964](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L964) | — |
| POST | `/api/internal/system-wake` | [L973](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L973) | — |
| POST | `/api/internal/network-context` | [L985](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L985) | — |
| POST | `/api/internal/mac-recording/state` | [L1008](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1008) | — |
| GET | `/api/internal/mac-recording/commands` | [L1027](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1027) | — |
| POST | `/api/internal/mac-recording/ingest` | [L1092](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1092) | — |
| GET | `/api/internal/mac-recording/status` | [L1243](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1243) | — |
| POST | `/api/internal/stream-event` | [L1281](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1281) | — |
| POST | `/api/internal/autopilot/evaluate` | [L1314](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1314) | — |
| POST | `/api/internal/error-ingest` | [L1344](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1344) | — |

## Webhook verification

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| POST | `/api/webhooks/{composio, datadog, betterstack, helius, 17track, github, custom}` | [L1383](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1383) | — |
| POST | `/api/pocket/webhook` | [L1411](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1411) | — |

## Session setup and login

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/auth/status` | [L1527](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1527) | [L63](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L63) |
| POST | `/api/auth/setup` | [L1551](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1551) | [L93](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L93) |
| POST | `/api/auth/login` | [L1573](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1573) | [L99](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L99) |
| POST | `/api/auth/logout` | [L1597](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1597) | [L104](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L104) |
| POST | `/api/auth/webauthn/auth/options` | [L1603](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1603) | [L144](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L144) |
| POST | `/api/auth/webauthn/auth/verify` | [L1620](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1620) | [L149](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L149) |

## Authenticated before showcase dispatch

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| POST | `/api/auth/showcase/enter` | [L1665](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1665) | [L107](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L107) |
| POST | `/api/auth/showcase/exit` | [L1674](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1674) | [L90](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L90) |
| GET | `/api/profile` | [L1683](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1683) | [L66](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L66) |
| PUT | `/api/profile` | [L1691](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1691) | [L66](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L66) |
| POST | `/api/onboarding/complete` | [L1705](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1705) | [L84](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L84) |
| POST | `/api/auth/reauth` | [L1740](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1740) | [L113](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L113) |

## Showcase event stream

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/events` | [L1760](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1760) | — |

## Live credentials, bootstrap and state

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/auth/webauthn/credentials` | [L1779](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1779) | [L120](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L120) |
| DELETE | `/api/auth/webauthn/credentials/:id` | [L1792](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1792) | [L124](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L124) |
| POST | `/api/auth/webauthn/register/options` | [L1798](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1798) | [L129](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L129) |
| POST | `/api/auth/webauthn/register/verify` | [L1808](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1808) | [L135](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L135) |
| POST | `/api/auth/change-password` | [L1832](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1832) | [L156](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L156) |
| POST | `/api/auth/rotate-agent-key` | [L1849](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1849) | [L162](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L162) |
| GET | `/api/network-context` | [L1857](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1857) | [L578](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L578) |
| PATCH | `/api/network-context/config` | [L1862](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1862) | [L587](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L587) |
| GET | `/api/events` | [L1886](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1886) | — |
| GET | `/api/console/bootstrap` | [L1905](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1905) | [L166](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L166) |
| GET | `/api/console/live-state` | [L1928](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1928) | [L170](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L170) |
| GET | `/api/history` | [L1988](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1988) | [L334](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L334) |
| POST | `/api/history/undo` | [L1992](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1992) | [L337](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L337) |
| POST | `/api/history/redo` | [L2003](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2003) | [L343](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L343) |
| POST | `/api/history/jump` | [L2014](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2014) | [L349](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L349) |
| DELETE | `/api/history` | [L2028](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2028) | [L334](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L334) |

## Tasks, ledger and documents

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| POST | `/api/tasks` | [L2035](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2035) | [L181](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L181) |
| PATCH, DELETE | `/api/tasks/:number` | [L2055](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2055) | [L184](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L184) |
| PATCH | `/api/subscriptions/:id` | [L2085](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2085) | [L189](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L189) |
| POST | `/api/household/entry` | [L2103](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2103) | [L199](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L199) |
| DELETE | `/api/household/entry/:number` | [L2138](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2138) | [L201](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L201) |
| POST | `/api/compliance` | [L2164](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2164) | [L211](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L211) |
| PATCH, DELETE | `/api/compliance/:number` | [L2177](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2177) | [L214](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L214) |
| PATCH | `/api/balances/:id` | [L2208](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2208) | [L564](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L564) |
| PATCH | `/api/settings` | [L2242](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2242) | [L570](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L570) |
| GET | `/api/ui-state` | [L2267](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2267) | [L572](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L572) |
| PATCH | `/api/ui-state` | [L2277](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2277) | [L572](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L572) |
| GET | `/api/documents/linked-tree` | [L2306](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2306) | [L541](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L541) |
| GET | `/api/documents/linked-file` | [L2326](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2326) | — |
| POST | `/api/documents` | [L2336](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2336) | [L219](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L219) |
| GET, POST, DELETE | `/api/documents/:number/file` | [L2348](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2348) | [L228](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L228) |
| PATCH, DELETE | `/api/documents/:number` | [L2442](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2442) | [L222](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L222) |

## Backups, ingestion and notifications

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/backups/status` | [L2477](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2477) | [L554](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L554) |
| POST | `/api/backups/run` | [L2481](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2481) | [L556](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L556) |
| POST | `/api/backups/recovery-key` | [L2491](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2491) | [L559](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L559) |
| POST | `/api/agent/ingest` | [L2496](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2496) | — |
| GET | `/api/notifications` | [L2529](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2529) | [L853](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L853) |
| POST | `/api/notifications/read` | [L2534](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2534) | [L856](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L856) |
| DELETE | `/api/notifications` | [L2545](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2545) | [L853](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L853) |
| POST | `/api/notifications/:number/undo-cascade` | [L2551](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2551) | [L873](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L873) |
| DELETE | `/api/notifications/:number` | [L2570](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2570) | [L862](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L862) |
| GET | `/api/agent/runs` | [L2577](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2577) | — |
| GET | `/api/agent/user-actions` | [L2582](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2582) | — |

## Insights, activity and errors

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| POST | `/api/insights` | [L2613](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2613) | [L233](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L233) |
| POST | `/api/insights/:number/copied-prompt` | [L2625](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2625) | [L240](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L240) |
| PATCH, DELETE | `/api/insights/:number` | [L2659](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2659) | [L236](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L236) |
| POST | `/api/telemetry/batch` | [L2691](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2691) | — |
| POST | `/api/actions/copied-prompt` | [L2707](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2707) | [L249](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L249) |
| POST | `/api/queue/state` | [L2741](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2741) | [L259](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L259) |
| GET | `/api/observability` | [L2778](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2778) | [L261](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L261) |
| POST | `/api/observability/settings` | [L2802](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2802) | [L263](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L263) |
| DELETE | `/api/observability` | [L2810](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2810) | [L261](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L261) |
| POST | `/api/errors/ingest` | [L2817](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2817) | — |
| GET | `/api/errors/overview` | [L2838](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2838) | — |
| GET | `/api/errors/issues/:number` | [L2844](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2844) | [L971](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L971) |
| POST | `/api/errors/issues/:number/heal` | [L2852](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2852) | [L974](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L974) |
| POST | `/api/errors/issues/:number/status` | [L2861](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2861) | [L979](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L979) |
| POST | `/api/errors/runs/:number/revert` | [L2874](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2874) | [L986](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L986) |
| POST | `/api/errors/runs/:number/cancel` | [L2883](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2883) | [L991](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L991) |
| POST | `/api/errors/config` | [L2890](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2890) | [L996](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L996) |
| POST | `/api/errors/scan` | [L2896](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2896) | [L1002](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L1002) |
| POST | `/api/errors/test` | [L2907](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2907) | [L1008](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L1008) |
| DELETE | `/api/errors/resolved` | [L2927](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2927) | [L1014](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L1014) |

## Clips, search and long-term memory

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/brain/clips` | [L2933](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2933) | — |
| POST | `/api/brain/clip` | [L2977](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L2977) | [L281](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L281) |
| POST | `/api/brain` | [L3208](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3208) | [L271](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L271) |
| GET | `/api/memory/brain-graph` | [L3222](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3222) | [L637](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L637) |
| GET | `/api/memory/overview` | [L3227](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3227) | [L639](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L639) |
| GET | `/api/memory/search` | [L3233](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3233) | [L646](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L646) |
| GET | `/api/memory/dossier/:key` | [L3251](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3251) | [L650](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L650) |
| GET | `/api/memory/episode/:key` | [L3261](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3261) | — |
| GET | `/api/memory/evolution-brief` | [L3270](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3270) | — |
| GET | `/api/memory/anticipation` | [L3276](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3276) | — |
| POST | `/api/memory/backfill` | [L3290](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3290) | [L654](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L654) |
| POST | `/api/memory/consolidate` | [L3296](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3296) | — |
| POST | `/api/memory/claim/:id/{promote, dismiss}` | [L3307](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3307) | — |
| POST | `/api/memory/evolution/:id/status` | [L3345](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3345) | [L676](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L676) |
| GET | `/api/memory/lexicon` | [L3406](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3406) | [L683](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L683) |
| POST | `/api/memory/lexicon` | [L3430](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3430) | [L683](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L683) |
| PATCH, DELETE | `/api/memory/lexicon/:id` | [L3454](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3454) | [L713](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L713) |

## Audio and speakers

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/pocket/status` | [L3493](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3493) | [L723](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L723) |
| POST | `/api/pocket/mac-recorder/command` | [L3497](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3497) | [L729](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L729) |
| PATCH | `/api/pocket/config` | [L3523](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3523) | [L735](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L735) |
| POST | `/api/pocket/check-keys` | [L3541](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3541) | [L741](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L741) |
| POST | `/api/pocket/sync` | [L3546](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3546) | [L746](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L746) |
| POST | `/api/pocket/upload` | [L3593](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3593) | [L755](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L755) |
| POST | `/api/pocket/recordings/:id/vote` | [L3633](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3633) | [L780](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L780) |
| GET | `/api/pocket/voiceprint` | [L3651](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3651) | — |
| POST | `/api/pocket/voiceprint/enroll` | [L3655](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3655) | [L796](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L796) |
| POST | `/api/pocket/voiceprint/apply-past` | [L3685](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3685) | [L834](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L834) |
| DELETE | `/api/pocket/voiceprint/samples/:id` | [L3705](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3705) | [L805](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L805) |
| DELETE | `/api/pocket/voiceprint/speakers/:id` | [L3713](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3713) | [L811](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L811) |
| POST | `/api/pocket/recordings/:id/speaker-label` | [L3721](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3721) | [L825](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L825) |
| POST | `/api/pocket/recordings/:id/reprocess` | [L3753](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3753) | [L764](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L764) |
| GET | `/api/pocket/recordings/:id/audio` | [L3781](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3781) | — |
| DELETE | `/api/pocket/recordings/:id` | [L3802](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3802) | [L788](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L788) |

## Brain entries, radar, work and comments

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| POST | `/api/brain/ingest` | [L3813](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3813) | — |
| PATCH, DELETE | `/api/brain/:number` | [L3841](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3841) | [L287](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L287) |
| POST | `/api/radar` | [L3864](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3864) | [L292](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L292) |
| PATCH, DELETE | `/api/radar/:number` | [L3876](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3876) | [L295](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L295) |
| POST | `/api/work/signals` | [L3907](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3907) | [L300](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L300) |
| POST | `/api/work/ingest` | [L3920](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3920) | — |
| PATCH, DELETE | `/api/work/signals/:number` | [L3945](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3945) | [L303](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L303) |
| GET | `/api/comments` | [L3976](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3976) | [L319](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L319) |
| POST | `/api/comments` | [L3988](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L3988) | [L319](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L319) |
| PATCH, DELETE | `/api/comments/:number` | [L4068](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4068) | [L322](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L322) |

## Background tasks, rules and Composio

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/ai-tasks` | [L4133](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4133) | — |
| POST | `/api/ai-tasks/run` | [L4144](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4144) | [L605](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L605) |
| POST | `/api/ai-tasks/mark-read` | [L4187](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4187) | [L621](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L621) |
| POST | `/api/ai-tasks/:number/{retry, cancel, save-to-brain}` | [L4206](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4206) | — |
| DELETE | `/api/ai-tasks/:number` | [L4266](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4266) | [L633](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L633) |
| GET | `/api/memories` | [L4276](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4276) | [L327](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L327) |
| POST | `/api/memories` | [L4283](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4283) | [L327](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L327) |
| PATCH, DELETE | `/api/memories/:number` | [L4332](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4332) | [L330](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L330) |
| GET | `/api/integrations/composio` | [L4393](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4393) | — |
| POST | `/api/integrations/composio/config` | [L4399](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4399) | [L395](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L395) |
| POST | `/api/integrations/composio/connect` | [L4411](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4411) | [L402](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L402) |
| POST | `/api/integrations/composio/disconnect` | [L4430](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4430) | [L407](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L407) |

## Autopilot, calendar and realtime services

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/autopilot/status` | [L4454](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4454) | [L877](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L877) |
| PATCH, POST | `/api/autopilot/config` | [L4458](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4458) | [L880](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L880) |
| POST | `/api/autopilot/sweep` | [L4464](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4464) | [L928](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L928) |
| POST | `/api/autopilot/evaluate` | [L4473](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4473) | [L896](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L896) |
| POST | `/api/autopilot/builds/:number/{execute, cancel, revert, feedback}` | [L4541](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4541) | — |
| GET | `/api/calendar-sync/status` | [L4576](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4576) | [L934](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L934) |
| POST, PATCH | `/api/calendar-sync/config` | [L4581](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4581) | [L937](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L937) |
| POST | `/api/calendar-sync/enqueue` | [L4587](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4587) | — |
| POST | `/api/calendar-sync/extract` | [L4596](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4596) | [L950](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L950) |
| POST | `/api/calendar-sync/events/:number/{approve, dismiss, undo, retry}` | [L4635](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4635) | — |
| GET | `/api/cortex/status` | [L4657](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4657) | [L412](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L412) |
| POST | `/api/cortex/config` | [L4661](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4661) | [L415](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L415) |
| POST | `/api/cortex/catchup` | [L4667](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4667) | [L421](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L421) |
| POST | `/api/cortex/benchmark-decisions` | [L4672](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4672) | [L433](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L433) |
| POST | `/api/cortex/critique-insights` | [L4696](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4696) | — |
| POST | `/api/cortex/test-providers` | [L4704](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4704) | [L427](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L427) |

## WhatsApp, workspace, T3 and email

| Method | Path | Handler | Browser client |
| --- | --- | --- | --- |
| GET | `/api/whatsapp/status` | [L4831](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4831) | [L438](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L438) |
| PATCH | `/api/whatsapp/accounts/:account` | [L4836](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4836) | [L441](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L441) |
| POST | `/api/whatsapp/accounts/:account/{pair/qr, pair/phone, pair/cancel, reconnect, disconnect, logout}` | [L4845](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4845) | — |
| GET | `/api/whatsapp/chats` | [L4872](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4872) | — |
| PATCH, POST | `/api/whatsapp/chats/policy` | [L4878](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4878) | [L502](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L502) |
| GET | `/api/whatsapp/messages` | [L4896](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4896) | [L510](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L510) |
| GET | `/api/whatsapp/search` | [L4902](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4902) | [L535](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L535) |
| GET | `/api/whatsapp/digest` | [L4908](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4908) | — |
| POST | `/api/whatsapp/voice-notes/sync` | [L4914](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4914) | [L515](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L515) |
| POST | `/api/whatsapp/voice-notes/transcribe` | [L4935](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4935) | [L527](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L527) |
| GET | `/api/lab/pulse` | [L4968](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4968) | — |
| GET | `/api/work/scope` | [L4976](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4976) | [L375](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L375) |
| PUT | `/api/work/scope` | [L4983](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L4983) | [L375](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L375) |
| POST | `/api/work/mute-project` | [L5003](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5003) | [L384](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L384) |
| GET | `/api/t3code/status` | [L5037](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5037) | — |
| POST | `/api/t3code/tldr/refresh` | [L5043](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5043) | [L366](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L366) |
| GET | `/api/agent/email-sync/status` | [L5051](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5051) | [L543](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L543) |
| POST | `/api/agent/email-sync/run` | [L5055](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L5055) | [L547](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/src/lib/api.ts#L547) |

## Showcase sandbox

The [session branch](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/index.ts#L1759-L1777) delegates here after handling profile and onboarding. Examples include synthetic datasets, in-session mutations, status stubs and prefix fallbacks. Start with the first match.

| Method | Pattern | Handler |
| --- | --- | --- |
| GET | `/api/console/bootstrap` | [L725](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L725) |
| GET | `/api/console/live-state` | [L729](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L729) |
| POST | `/api/auth/showcase/reset` | [L742](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L742) |
| POST | `/api/showcase/reset` | [L742](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L742) |
| GET | `/api/ui-state` | [L748](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L748) |
| PATCH | `/api/ui-state` | [L757](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L757) |
| GET | `/api/history` | [L774](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L774) |
| DELETE | `/api/history` | [L777](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L777) |
| POST | `/api/history/undo` | [L782](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L782) |
| POST | `/api/history/redo` | [L792](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L792) |
| POST | `/api/history/jump` | [L802](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L802) |
| GET | `/api/notifications` | [L817](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L817) |
| POST | `/api/notifications/read` | [L821](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L821) |
| DELETE | `/api/notifications` | [L830](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L830) |
| POST | `/api/queue/state` | [L836](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L836) |
| POST | `/api/tasks` | [L862](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L862) |
| PATCH, DELETE | `/api/tasks/:number` | [L867](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L867) |
| POST | `/api/radar` | [L882](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L882) |
| PATCH, DELETE | `/api/radar/:number` | [L887](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L887) |
| POST | `/api/insights` | [L902](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L902) |
| POST | `/api/insights/:number/copied-prompt` | [L910](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L910) |
| PATCH, DELETE | `/api/insights/:number` | [L914](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L914) |
| GET | `/api/brain/clips` | [L929](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L929) |
| POST | `/api/brain/clip` | [L944](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L944) |
| POST | `/api/brain` | [L1002](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1002) |
| PATCH, DELETE | `/api/brain/:number` | [L1007](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1007) |
| POST | `/api/work/signals` | [L1022](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1022) |
| PATCH, DELETE | `/api/work/signals/:number` | [L1027](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1027) |
| PATCH | `/api/subscriptions/:id` | [L1042](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1042) |
| POST | `/api/compliance` | [L1051](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1051) |
| PATCH, DELETE | `/api/compliance/:number` | [L1059](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1059) |
| GET | `/api/documents/linked-tree` | [L1074](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1074) |
| GET | `/api/documents/linked-file` | [L1077](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1077) |
| GET, POST, DELETE | `/api/documents/:number/file` | [L1082](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1082) |
| POST | `/api/documents` | [L1127](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1127) |
| PATCH, DELETE | `/api/documents/:number` | [L1132](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1132) |
| POST | `/api/household/entry` | [L1147](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1147) |
| DELETE | `/api/household/entry/:number` | [L1198](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1198) |
| PATCH | `/api/balances/:id` | [L1238](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1238) |
| PATCH | `/api/settings` | [L1282](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1282) |
| GET | `/api/comments` | [L1324](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1324) |
| POST | `/api/comments` | [L1328](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1328) |
| PATCH, DELETE | `/api/comments/:number` | [L1375](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1375) |
| GET | `/api/memories` | [L1427](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1427) |
| POST | `/api/memories` | [L1431](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1431) |
| PATCH, DELETE | `/api/memories/:number` | [L1468](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1468) |
| GET | `/api/whatsapp/status` | [L1517](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1517) |
| GET | `/api/whatsapp/chats` | [L1520](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1520) |
| GET | `/api/whatsapp/messages` | [L1542](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1542) |
| GET | `/api/whatsapp/search` | [L1550](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1550) |
| POST | `/api/whatsapp/voice-notes/sync` | [L1560](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1560) |
| POST | `/api/whatsapp/voice-notes/transcribe` | [L1563](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1563) |
| PATCH, POST | `/api/whatsapp/chats/policy` | [L1566](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1566) |
| PATCH | `/api/whatsapp/accounts/:account` | [L1576](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1576) |
| POST | `/api/whatsapp/accounts/:account/{pair/qr, pair/phone, pair/cancel, reconnect, disconnect, logout}` | [L1597](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1597) |
| GET | `/api/integrations/composio` | [L1657](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1657) |
| any | `/api/integrations/composio*` | [L1660](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1660) |
| GET | `/api/lab/pulse` | [L1671](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1671) |
| GET | `/api/t3code/status` | [L1674](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1674) |
| POST | `/api/t3code/tldr/refresh` | [L1677](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1677) |
| GET, PUT | `/api/work/scope` | [L1680](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1680) |
| POST | `/api/work/mute-project` | [L1692](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1692) |
| GET | `/api/observability` | [L1697](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1697) |
| POST | `/api/observability/settings` | [L1701](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1701) |
| DELETE | `/api/observability` | [L1706](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1706) |
| POST | `/api/errors/ingest` | [L1711](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1711) |
| GET | `/api/errors/overview` | [L1714](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1714) |
| any | `/api/errors/*` | [L1766](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1766) |
| GET | `/api/agent/email-sync/status` | [L1771](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1771) |
| POST | `/api/agent/email-sync/run` | [L1774](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1774) |
| GET | `/api/backups/status` | [L1791](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1791) |
| POST | `/api/backups/run` | [L1794](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1794) |
| POST | `/api/backups/recovery-key` | [L1810](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1810) |
| GET | `/api/ai-tasks` | [L1819](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1819) |
| POST | `/api/ai-tasks/run` | [L1825](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1825) |
| POST | `/api/ai-tasks/mark-read` | [L1896](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1896) |
| POST | `/api/ai-tasks/:number/{retry, cancel, save-to-brain}` | [L1913](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L1913) |
| DELETE | `/api/ai-tasks/:number` | [L2000](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2000) |
| GET | `/api/memory/brain-graph` | [L2008](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2008) |
| GET | `/api/memory/overview` | [L2233](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2233) |
| any | `/api/memory/*` | [L2374](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2374) |
| GET | `/api/pocket/status` | [L2379](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2379) |
| any | `/api/pocket/*` | [L2531](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2531) |
| GET | `/api/autopilot/status` | [L2536](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2536) |
| any | `/api/autopilot/*` | [L2566](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2566) |
| GET | `/api/calendar-sync/status` | [L2569](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2569) |
| any | `/api/calendar-sync/*` | [L2599](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2599) |
| any | `/api/cortex/*` | [L2602](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2602) |
| any | `/api/telemetry*` | [L2607](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2607) |
| any | `/api/actions*` | [L2607](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/dashboard/server/showcaseSandbox.ts#L2607) |

## Go bridge

[Router registration](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L66-L77) wraps all but health with the bridge’s own authentication. The account prefix handles settings and device actions. See [Integrations](05-integrations.md) for pairing, polling and event delivery.

| Registered path | Function | Source |
| --- | --- | --- |
| `/health` | `handleHealth` | [L98](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L98) |
| `/accounts` | `handleAccounts` | [L131](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L131) |
| `/accounts/` | `handleAccountAction` | [L152](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L152) |
| `/chats` | `handleChats` | [L244](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L244) |
| `/chats/policy` | `handleChatPolicy` | [L271](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L271) |
| `/messages` | `handleMessages` | [L292](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L292) |
| `/messages/transcript` | `handleMessageTranscript` | [L342](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L342) |
| `/voice-notes` | `handleVoiceNotes` | [L320](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L320) |
| `/search` | `handleSearch` | [L385](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L385) |
| `/digest` | `handleDigest` | [L408](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L408) |
| `/events/log` | `handleConnLog` | [L433](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L433) |
| `/events` | `handleSSE` | [L446](https://github.com/alaadotsol/your-os/blob/8f402ad3a42ed00cd6fbdd2b2d723a0e42bf8eb7/whatsapp-bridge/internal/api/server.go#L446) |
