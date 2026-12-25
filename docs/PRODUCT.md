# Agent Usage — Product Source of Truth

> Single reference for what Agent Usage is, every feature it has, how each one works, the design system, and why things are built the way they are. Written for humans and coding agents starting with zero context. Updated for v2 Phase 1 (identity + community), 2026-10-18.
>
> v2 roadmap (design canvas `VkzoP7LAcYrMCn3SoW4vwm`, blueprint `Agent_Usage_Identity_Platform_Blueprint_2026-10-16_v2.md`): **Phase 1 Identity + Community** (this document) → **Phase 2 Portfolio** on `{handle}.agentusage.app` (templates, editor, feature posts, Discover, contact) → **Phase 3 Launches** (Product Hunt-style daily board by country).
>
> Setup and API usage: [`README.md`](../README.md). npm package page: [`cli/README.md`](../cli/README.md).

---

## 1. What it is

**Agent Usage** is a professional identity network for people building with AI coding agents: a booked public name (`agentusage.app/u/{handle}`), a profile with projects and writing, a Medium-style Community for posts, comments and upvotes, and the original public leaderboard of token usage. Usage is the discovery hook; work and writing are the reason to stay. Developers install a small open-source companion (`npx agentusage-cli login`) that reads token counts from the local logs of their coding tools and uploads **daily totals per tool and model — never prompts, code, paths or credentials**. The website ranks developers by reported tokens, filterable by period, country, tool and model, and shows how trustworthy each number is.

Two halves, two audiences:

| | Who | What they run | What they need |
|---|---|---|---|
| **SaaS** | The owner (TanjinAlam / InovixLabs) | Next.js app + MongoDB on Dokploy | Hosting, DB, Google OAuth |
| **Companion** | Every user | `npx agentusage-cli …` | Node ≥ 22.13. Nothing to host, no DB, no config |

### At a glance

| | |
|---|---|
| Live site | https://agentusage.app (Cloudflare in front of a self-hosted Docker deployment) |
| npm package | [`agentusage-cli`](https://www.npmjs.com/package/agentusage-cli) — command `agentusage`. From **0.6.0**; 0.3.0–0.5.0 were published as `@piash.tanjin/agent-usage` (deprecated, still accepted by the server) |
| Repository | public, MIT licensed; `main` is protected and changes land by reviewed pull request (merge = deploy) |
| Stack | Next.js 16.4 (App Router, Turbopack) · React 19.3 · MongoDB driver 7.10 · Better Auth 1.7.7 · TypeScript 5.9 |
| Database | Dedicated MongoDB 8, db `agentusage` |
| Sign-in | Google OAuth (production consent screen "Agent Usage") |
| Origin | Built from the "Agent Usage Portal" design canvas and the "Agent Usage" design system |

---

## 2. How it works end to end

```
 User's machine                                   agentusage.app (Next.js on Dokploy)            MongoDB
 ─────────────────────────────                    ─────────────────────────────────────          ─────────
 npx …agent-usage login ──POST /api/cli/start──▶  creates cli_logins {userCode, deviceCode#} ──▶  cli_logins (TTL 10 min)
   prints code + opens /cli?code=XXXX-XXXX
                                Browser: /signin (Google) → /onboarding (name, country) → /cli → Approve
   polls POST /api/cli/poll  ◀── 202 pending … 200 {token, deviceId} (exactly once) ─────────────▶  devices {tokenHash}
   writes ~/.agent-usage/config.json (0600)
   collect() reads local logs ─POST /api/ingest (Bearer device token, x-agentusage-client)──▶  checkUpload + fingerprints ─▶ records, id_fingerprints, profiles.flags
   offers auto-sync: launchd / systemd / cron / schtasks every 30 min → `sync --quiet`
 Web dashboard ◀── GET /api/leaderboard, /api/me, /api/me/stats ── aggregates records per user/provider/family/date
 agentusage verify claude|codex|cursor ─POST /api/verify/:p─▶ checks with the provider, stores Verification, discards token
```

---

## 3. Roles

| Role | Identified by | Can |
|---|---|---|
| Visitor | nothing | Home, Leaderboard (all filters), Privacy, Terms |
| Signed-in user | Better Auth session cookie (Google) | Onboarding, Profile, approve CLI logins, toggle public/private, disconnect devices, delete usage, share snapshot |
| Device | `Authorization: Bearer <device token>` (sha256 stored) | `/api/ingest`, `/api/verify/*`, `/api/unpair` |
| Owner/admin | `Authorization: Bearer $ADMIN_TOKEN` | `/api/admin/flagged`, `/api/admin/users/:id/clear-flags` |

A profile's **standing** (`standing()` in `lib/server.ts`):
- `review` — has any flag → shown under the board, not ranked.
- `new` — within `PROBATION_DAYS` (7) of first device pairing and no verified account → shown as "New", not ranked.
- `ranked` — otherwise. Verifying any account skips probation.

---

## 4. Feature catalogue

### 4.1 Website pages (`app/`, `components/`)

| Route | Component | What it does |
|---|---|---|
| `/` | `components/Home.tsx` | **Leaderboard first.** Hero "See where you rank." with one primary CTA, **Join the leaderboard** (signed out → sign in → onboarding; needs onboarding → `/onboarding`; no usage → `/connect`; has usage → "See your rank" → `/leaderboard`), "Browse the leaderboard", and the copyable `npx agentusage-cli login` (hidden once usage is in). Beside it, "Top builders this month": live top 5 with country and **top model**. Then three steps (Sign in → Connect your machine → See where you rank), Community posts, "Your profile, too" (name claim + example profile, moved down from the hero), and a closing CTA |
| `/signin` | `components/SignIn.tsx` (dynamic page) | "Continue with Google". With `AUTH_DEV_LOGIN=1` (dev only) also email + password. `?next=` is restricted to same-site paths (`safeNext`) |
| `/onboarding` | `components/Onboarding.tsx` | "Get on the leaderboard", 3 steps with progress bar: **1 Name** (handle claim, display name, goal) → **2 Leaderboard** ("Show me on the leaderboard", **on by default** on first visit; country, required; **profession**, optional searchable dropdown (`ProfessionPicker`); what visitors see) → **3 Connect** (the `/connect` page embedded with a "Last step" label and **Skip for now** → `/leaderboard`). With `?next=` (sent here to comment, write, vote or approve a CLI login) step 2 returns to `next` instead of step 3. Starts at the first unfinished step: no handle → 1, no country → 2, no usage → 3. Projects are added from the dashboard, not here. `?step=`, `?handle=` and `?next=` supported |
| `/connect` | `components/ConnectCli.tsx` | "Connect your machine to get ranked": copyable `npx agentusage-cli login`, then Approve, then the first sync, polled live from `/api/me` every 2 s. After the sync: month total, top models, whether you're on the leaderboard (link to Privacy to hide/show), **See your rank** and View my usage. Example terminal, example record, what it reads, review-prompt button. `skipHref` prop (onboarding step 3) adds Skip for now |
| `/cli?code=` | `components/CliApprove.tsx` | Device approval: shows device name + CLI version + the code, Approve / Deny. Redirects to sign-in or onboarding first if needed |
| `/leaderboard` | `components/Leaderboard.tsx` | Filters: Time period (This month / Last 7 days / Today / All time), Country, Provider (tool), Model (families present in data), **Trust** (Everyone / Verified accounts / Live-tracked usage only). Table: Rank, Developer (profession icon from `lib/professions.ts` with its name as tooltip, + "(you)", Verified badge, "· sample"), Country, Tokens (compact, exact on hover), **Top model** (the row's most-used model under the current filters, `Row.model`, shown via `modelName()`: the Rankings seed name or the raw id), **Trust** (`LiveBadge`: "N% live" / "Self-reported"), Source (tools), Last sync. Below: "Not ranked yet" list (New / Review). "You're not on the leaderboard yet" banner with the login command when signed in without usage. **Tokens / Water** toggle (`?board=water`): the water board ranks by estimated mL per 1M tokens, lowest first (`board()` with `metric: 'water'`), among entrants with at least `WATER_MIN` tokens in the period (100M month/all, 25M week, 5M day); columns add Water per 1M tokens (highlighted as the sort column) and Total water, and drop Source and Last sync; an explainer says it ranks efficiency, not volume, with a link back to the Tokens board; the not-ranked-yet list is hidden there. **Share** menu in the header (`ShareButton`): your own `/u/<handle>?tab=usage` when signed in with public usage, otherwise this board (keeping `?board=water`) |
| `/profile` | `components/Profile.tsx` | Header (avatar initial, name, country, public/private badge, Connected · last sync, Public toggle, Share snapshot). **Get on the leaderboard properly** checklist (`components/GetRanked.tsx`, steps from `getRankedSteps()` in `lib/standing.ts`, `#get-ranked`): Clear the review (first when flagged: advice per flag rule from `FLAG_HELP`, the flag details, Ask for a review by email) → Connect → Keep auto-sync on and up to date (open while any device runs a companion older than 0.5 or nothing synced for 24 h; copyable `@latest autosync on`) → Show usage publicly → Verify → Join on the rank date (`new`). Hidden once every step is done. Trust summary (`LiveBadge` + live %, update hint for pre-evidence data). **Verified accounts** card (Claude / ChatGPT / Cursor with status or the `verify` command). Stats: This month (compact), Rank · country, Active days, Coverage (tool · since date). Daily reported tokens bar chart (current month, UTC). Model breakdown (top 6 raw model IDs, compact). Connected devices (status, collector version, Disconnect). Delete my usage (two-step confirm) |
| (dialog) | `components/ShareDialog.tsx` | Share a usage snapshot: Style Terminal/JSON, Theme Dark/Light, Frame Indigo/Teal/Plain, Size X·LinkedIn 1200×630 / Square 1080×1080, Period This month / All time, include Rank/Model breakdown/Country/API value (list prices)/Water estimate (model rows give way so the card never clips: 11 lines landscape, 15 square). Download PNG (canvas render), Copy image, Copy link, Post on X, Share on LinkedIn. Links go to the person's Usage tab, `/u/<handle>?tab=usage`, only when usage is public; otherwise to `/leaderboard` (`sharePath()` in `lib/data.ts`), with a note saying so |
| `/dashboard` status cards | `components/Dashboard.tsx` (`CompanionCard`), `components/GetRanked.tsx` (`StandingCard`) | Top of the dashboard home. **Companion** (connected / stale / not connected). **Leaderboard**: badge from `standingBadge()` (Not on the board / Private / Under review / Joins <date> / On the board), the next unfinished step, "N of M steps done", and **What to do** (or **See why and fix it** when under review) → `/dashboard/usage#get-ranked` |
| `/dashboard/usage` → "What your tokens are worth" | `components/UsageValue.tsx` | Below the usage stats. Period This month / All time. Cards: **API value** (badges "Your rates" / "Estimate"), **Saved by caching**, **Water, estimated** (links to `/water`). "Where tokens and cost go": two 100% stacked bars (Tokens, Cost) over cache read · input · cache write · output, with a labelled legend (tokens, share, dollars, share). **By model** table: tokens + rate per kind, API value; **Edit rates** opens labelled per-model inputs (US$ per 1M) saved in `localStorage` (`agentusage.rates.v1`), Reset to list prices; models without a list price show "Add a rate". Estimate banner when records predate CLI 0.7. Skeleton while stats load |
| `/water` | `app/water/page.tsx` → `components/WaterView.tsx` | Public method page. Signed in with usage: the range as the headline (low = cooling only, high = full lifecycle), four equivalents as ranges, the three methods on a log-scale line, "Share my water card" (opens ShareDialog with API value + water on). Always: the weighting table, the mL-per-1K table, "What this can't tell you", sources. Signed out: sign-in CTA and a per-million-tokens example |
| `/privacy`, `/terms` | `app/privacy/page.tsx`, `app/terms/page.tsx` | Required by Google OAuth publishing; must stay accurate to what's collected |
| icons / previews | `app/icon.svg`, `app/favicon.ico`, `app/apple-icon.tsx`, `app/opengraph-image.tsx`, `app/twitter-image.tsx`, `app/brand-mark.tsx` | Favicon, iOS icon, 1200×630 link-preview card (IBM Plex from `assets/`), prerendered at build. Root metadata sets `metadataBase`, Open Graph and `summary_large_image` |

Shell (`components/Shell.tsx`): sticky header (logo, Leaderboard, My profile, Join/Connect/Connected badge, Sign out, avatar), footer (Privacy, Terms, npm link), `useMe()` context (`me` undefined = loading, null = signed out).

### 4.2 Companion CLI (`cli/`)

Commands (`cli/bin.js`):

| Command | Behaviour |
|---|---|
| `login [--name DEVICE] [--only a,b] [--no-browser] [--server URL]` | Device authorization flow; saves config; uploads history; offers auto-sync (`--autosync` / `--no-autosync`) |
| `sync [--quiet]` | Collect + upload now; prints accepted, "Not counted (n)" reasons and review flags; writes `state.json` |
| `autosync on\|off\|status [--every MIN]` | Installs/removes the OS job (default 30 min) running a private copy in `~/.agent-usage/app` |
| `watch [--every MINUTES]` | Foreground loop (default 5 min) |
| `preview` | Prints the last 5 records exactly as they'd be uploaded |
| `status [--period YYYY-MM\|all]` | Local totals by tool and model, sign-in + auto-sync state; no network |
| `verify [claude\|codex\|cursor] [--yes]` | Proves account ownership (see §5.6) |
| `logout` (alias `unpair`) | Revokes device server-side, removes auto-sync job, config and app copy |

Defaults: `DEFAULT_SERVER = 'https://agentusage.app'` (override `--server` / `AGENT_USAGE_SERVER`), home `~/.agent-usage` (override `AGENT_USAGE_HOME`). Every request carries `x-agentusage-client: <version>+<sha256 of autosync.js,bin.js,collect.js>`.

**Sources and counting rules** (`cli/collect.js`, `READERS`; rules follow [CodexBar](https://github.com/steipete/CodexBar)):

| Source | Reads | Request ID | Counting |
|---|---|---|---|
| `claude` Claude Code | `~/.claude/projects/**/*.jsonl` (`$CLAUDE_CONFIG_DIR`) | Anthropic `message.id` (`msg_…`) | Lines with `message.usage`; dedupe globally by message id (last wins) — streaming repeats lines and resumed sessions copy history. input = `input_tokens + cache_creation_input_tokens`, cached = `cache_read_input_tokens` |
| `codex` Codex | `~/.codex/sessions`, `archived_sessions` (`$CODEX_HOME`) | `<rollout file>#<turn>` | `token_count` running totals → deltas; `input_tokens` includes cached, so input = input − cached; model from latest `turn_context` |
| `pi` Pi / OMP | `~/.pi/agent/sessions`, `~/.omp/agent/sessions` | `<session id>:<entry id>` | Assistant entries; dedupe by session + entry (forks copy entries); input = `input + cacheWrite`, cached = `cacheRead`, reasoning already in output |
| `opencode` OpenCode | `~/.local/share/opencode/opencode.db` (SQLite via `node:sqlite`) | message row `id` | `json_extract` on assistant rows only (no content loaded); output = output + reasoning |
| `muse` Muse Code | `~/.local/share/muse/sessions/**/session.jsonl` (`$MUSE_SESSIONS_DIR`) | event `id` | Only `model_completed` / `automated_review_completed`; cached/reasoning are subsets; `recorded_at` in µs |
| `gemini` Gemini CLI | `~/.gemini/tmp/*/chats/session-*.json` | `<sessionId>:<message id>` | `type: gemini` messages; input includes cached; thoughts → output. Not verified on real data |
| `cursor` Cursor | — no local token logs | — | Only via `verify cursor` (server pulls Cursor's own usage events) |

A source that can't be read (missing table, unexpected format) is reported as `skipped (<reason>)` in the local summary and its rows are dropped; the other sources still upload. The reason never leaves the machine.

**Uploaded record** (one per tool + model + UTC day):

```json
{ "provider": "claude", "model": "claude-fable-5-2", "date": "2026-10-16",
  "input_tokens": 860794, "cached_input_tokens": 89551127, "output_tokens": 142780, "cache_write_tokens": 610233,
  "requests": 202, "max_context": 735256, "max_output": 5220,
  "digest": "v1:<sha256 over sorted id:input:cached:output>", "ids": ["<16-hex>", "…≤20"],
  "event_id": "<sha256(deviceId|provider|model|date)[:32]>", "collector_version": "0.5.0" }
```

`cache_write_tokens` (CLI 0.7+, optional) is the part of `input_tokens` written to the prompt cache: Claude `cache_creation_input_tokens`, Pi `cacheWrite`, OpenCode `tokens.cache.write`; 0 for tools without one. It is a **subset** of input, so totals and the `v1:` digest are unchanged and re-syncing an old day never trips `history-rewrite`; the server rejects it above `input_tokens` and stores it as `cacheWrite`.

**Auto-sync** (`cli/autosync.js`, pure `plan()` + `enable/disable/isEnabled`):
- macOS: `~/Library/LaunchAgents/app.agentusage.sync.plist` (`StartInterval`, `RunAtLoad`, low-priority IO), bootstrapped into `gui/<uid>`.
- Linux: `~/.config/systemd/user/agentusage-sync.{service,timer}`; falls back to a crontab line tagged `# agentusage-autosync`.
- Windows: Task Scheduler `AgentUsageSync`.
- Job runs `node ~/.agent-usage/app/bin.js sync --quiet` with `AGENT_USAGE_HOME` set; log `~/.agent-usage/autosync.log`. The private copy is refreshed by `login` or `autosync on`; it does **not** self-update.

### 4.3 API (`lib/server.ts` + `lib/community-api.ts` routes, dispatched by `app/api/[...path]/route.ts`; auth by `app/api/auth/[...all]/route.ts`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| * | `/api/auth/*` | — | Better Auth (Google, dev email) |
| GET / PATCH | `/api/me` | session | Profile (incl. handle, goal, headline, about, location, links), devices, `unread`, `hasUsage`, `needsOnboarding` (no handle, country or name), `status`, `rankableFrom` / update name, country, isPublic, profession (a `lib/professions.ts` key or `''`), goal, headline (90), about (600), location (60), links (≤ 4) |
| GET | `/api/me/stats` | session | month + all `PeriodStats`, daily (month, UTC), coverage, `evidence {livePct, evidencePct}` |
| POST | `/api/me/delete-usage` | session | Delete records, revoke devices, set `deletedUsageAt` |
| POST | `/api/devices/:id/disconnect` | session | Revoke a device |
| POST | `/api/cli/start` | — | New login: `{deviceCode, userCode, verifyUrl, interval: 2, expiresIn: 600}` |
| POST | `/api/cli/poll` | device code | 202 pending · 200 approved (token once) · 403 denied · 410 expired |
| GET | `/api/cli/lookup?code=` | session | Device name/version for the approval page |
| POST | `/api/cli/approve` | session | Approve/deny; requires finished profile; enforces `MAX_DEVICES` |
| POST | `/api/ingest` | device | Upload records → `{accepted, rejected[], flags[], status}`; 426 below `MIN_CLIENT_VERSION` |
| POST | `/api/verify/(claude\|codex\|cursor)` | device | Account verification (token used once, never stored) |
| POST | `/api/unpair` | device | CLI revokes itself |
| GET | `/api/leaderboard` | optional | `period, country, provider, model, trust=verified\|live` → `{rows, pending, total, label, sample, models, probationDays}` |
| GET | `/api/handles/:h` | optional (IP rate-limited) | `{handle, available, problem, suggestions[]}` — format rules, reserved names, taken → up to 3 free alternatives |
| POST | `/api/me/handle` | session | Claim/change your handle (unique index decides races → 409) |
| POST / GET | `/api/assets`, `/api/assets/:id` | session / public | Upload PNG/JPEG/WebP ≤ 5 MB (raw body, sniffed by signature) → `{url}`; serve with immutable cache, `nosniff`, sandbox CSP |
| GET / POST | `/api/me/projects` | session | List / create (≤ 30) projects |
| PATCH / DELETE | `/api/me/projects/:id` | session | Edit / delete own project (clears it from drafts) |
| POST | `/api/me/projects/order` | session | Reorder `{ids}` |
| GET / POST | `/api/me/posts` | session (+handle to create) | My posts (EditorPost) / new draft `{draft?}` |
| GET / PATCH | `/api/me/posts/:id` | author | Draft with `version` / autosave `{version, draft}` → 409 on a stale version |
| POST | `/api/me/posts/:id/publish` | author | `{version}` → validates, renders, sets `published`; keeps `firstPublishedAt`; refuses `removed` |
| POST / DELETE | `/api/me/posts/:id/unpublish`, `/api/me/posts/:id` | author | Hide from everyone else / delete with its comments, votes, notifications |
| GET | `/api/community/posts` | public | `sort=latest\|top, q, tag, offset, limit` → `{posts: PostCard[], more}` |
| GET / POST | `/api/community/posts/:id/comments` | public / author-eligible | Discussion tree (404 unless the post is live) / comment `{body, parentId?}` |
| PATCH / DELETE | `/api/community/comments/:id` | comment author | Edit (sets `editedAt`) / soft-delete (body wiped) |
| PUT / DELETE | `/api/community/posts/:id/upvote` | eligible | Idempotent add / remove → `{voted, votes, comments}`; no self-votes |
| POST | `/api/community/reports` | session | `{targetType: post\|comment, targetId, reason, note}`; duplicates absorbed |
| GET | `/api/me/notifications` | session | Latest 60 (`?filter=unread`); text only while the post and comment are still public |
| POST | `/api/me/notifications/read` | session | `{ids?}` (none = all) → `{unread}` |
| GET / POST | `/api/admin/reports`, `/api/admin/reports/:id` | admin | Open reports with target summary / `{action: remove\|dismiss}` |
| POST | `/api/admin/users/:id/community-ban` | admin | `{banned}` — blocks posting, commenting, voting; usage ranking untouched |
| GET | `/api/admin/flagged` | admin | Flagged profiles with flag details |
| POST | `/api/admin/users/:id/clear-flags` | admin | Clear flags after review |

---

## 5. Trust and anti-fraud

The honest model: data comes from logs on machines users control, so it **cannot be proven genuine**. The system makes cheating expensive and visible, and labels how trustworthy each number is. Residual risk: someone fabricating realistic logs in real time under every physical limit can't be caught from logs alone; their fake usage is capped at what a heavy real user could do, and only provider cross-checks (Claude weekly limit, Cursor API) can expose them.

### 5.1 Upload checks — `checkUpload()` in `lib/trust.ts`

**Rejected** (record not stored, reason returned):
- date in the future (> tomorrow UTC) or before 2023-01-01
- record total > `MAX_RECORD_TOKENS`
- evidence present and: `requests < 1`, `max_context > MAX_CONTEXT_TOKENS`, `max_output > MAX_OUTPUT_TOKENS`, or `total > requests × (max_context + max_output)`
- self-reported `cursor` records (Cursor only via verification)
- malformed fields (`validRecord`)

**Flagged** (stored; profile → `review`, not ranked until an admin clears it):

| Rule | Trigger |
|---|---|
| `daily-cap` | user's tokens on a day > `DAILY_FLAG_TOKENS` |
| `request-rate` | user's requests on a day > `DAILY_REQUEST_FLAG` |
| `history-rewrite` | a day older than 3 days re-uploaded with > 25% **and** > 10M more tokens. A changed digest alone no longer flags (Dec 2026): late-written logs and collector updates nudged old days up by a few percent and put honest users in review |
| `shared-logs` | uploaded request fingerprints already owned by another account (flags the later uploader only) |
| `modified-client` | client header hash ≠ hash of the same version's files on npm |
| `usage-ratio` | at `verify claude`: tokens per 1% weekly limit > `RATIO_OUTLIER_FACTOR` × median of ≥ `RATIO_MIN_PEERS` verified users on the same plan |

### 5.2 Limits (env-overridable, `LIMITS` in `lib/trust.ts`)

| Env | Default | Calibrated from |
|---|---|---|
| `MAX_RECORD_TOKENS` | 10e9 | — |
| `DAILY_FLAG_TOKENS` | 3e9 | ≈3.4× owner's heaviest real day (877M) |
| `MAX_CONTEXT_TOKENS` | 2e6 | largest real request seen 966,891 (1M-context Claude) |
| `MAX_OUTPUT_TOKENS` | 2e5 | largest real response 39,016 |
| `DAILY_REQUEST_FLAG` | 20000 | ≈18× owner's busiest day (1,112 requests) |
| `LIVE_WINDOW_HOURS` | 36 | — |
| `MAX_DEVICES` | 5 | — |
| `PROBATION_DAYS` | 7 | — |
| `RATIO_MIN_PEERS` / `RATIO_OUTLIER_FACTOR` | 10 / 3 | — |
| `CODEX_MAX_AGE_DAYS` | 30 | Codex ID tokens expire hourly but stay verifiable |
| `MIN_CLIENT_VERSION` | unset | set to `0.5.0` once users have updated |

### 5.3 Evidence and edit detection
- `digest` commits to a day's exact requests the first time it's synced; auto-sync makes that ≤ 30 min after the fact. Editing past logs changes the digest → `history-rewrite`. Re-reading or resumed sessions don't change it (readers dedupe).
- Digest scheme is versioned (`v1:`); comparisons only within the same scheme so collector changes don't cause false flags.

### 5.4 Live vs backfill
- A record is **live** if it arrived with evidence within `LIVE_WINDOW_HOURS` after its UTC day ended (`firstSeenAt`, `live` on the record). Days first uploaded by a pre-evidence client get their live status from their first evidence upload.
- Provider-verified records (Cursor) count as live.
- Leaderboard rows show `livePct`; `trust=live` ranks only live usage. Profile shows the user's own live %.

### 5.5 Copy detection (`id_fingerprints`)
- Each record carries ≤ 20 truncated `sha256(requestId)` (lowest hashes → deterministic sample).
- Owned by another user → `shared-logs` flag. Owned by another device of the same user with ≥ 50% overlap → record skipped ("already synced from another of your devices") so copied logs count once.

### 5.6 Account verification (`lib/trust.ts`)

| Account | How | What leaves the machine | Proves |
|---|---|---|---|
| Codex (ChatGPT) | RS256 signature on Codex `id_token` checked against `https://auth.openai.com/.well-known/jwks.json`; `iss`, `aud = app_EMoamEEZ73f0CkXaXp7hrann`, `iat` ≤ 30 days | ID token only (can't act as user) | account, plan |
| Claude | `GET api.anthropic.com/api/oauth/profile` + `/api/oauth/usage` with Claude Code OAuth token (`anthropic-beta: oauth-2025-04-20`), then discarded | login token once, after y/N | account, plan (`rate_limit_tier`), weekly % used → ratio check |
| Cursor | `cursor.com/api/auth/me` + paginated `POST /api/dashboard/get-filtered-usage-events` with `WorkosCursorSessionToken`, then discarded | login token once, after y/N | account, **Cursor's own token counts** (stored as `verified: true` records) |

One provider account can back one profile (`claims` collection, hashed account id). Claude/Cursor endpoints are undocumented (same as CodexBar) and may change.

### 5.7 Client tripwire — `lib/client-integrity.ts`
Server downloads the claimed version's tarball from the npm registry (integrity-checked, cached per process), untars it with a built-in reader, and compares `clientHash()` of the three client files. `unpublished` and `unchecked` (npm unreachable) are never punished. **Not a security boundary** — a modified client can report the original hash; it catches casual edits and powers `MIN_CLIENT_VERSION`.

---

## 5A. Identity and Community rules (`lib/community.ts`, `lib/community-api.ts`, `lib/richtext.ts`)

- **Handles**: 3–30 of `a-z 0-9 -`, no leading/trailing/double hyphen, not in `RESERVED` (routes, subdomains, `admin`, `www`…). Unique partial index on `profiles.handle` decides simultaneous claims. Changing a handle breaks old `/u/` links (no redirects yet).
- **One post model** for questions, tutorials, showcases and workflows. A post keeps a private `draft` (autosaved, optimistic `version`) and a public `published` snapshot; Publish/Update copies the draft after validation (title, non-empty body, alt text on the cover and every image). `firstPublishedAt` is set once, so editing or republishing never re-enters Latest. `publishedVersion ≠ version` ⇒ "unpublished changes".
- **Visibility**: public reads require `status: 'published'` and not `removed`. Unpublished/removed posts 404 for everyone but the author, disappear from the feed, profile and search, and their comments, votes and notifications become unreadable. A moderator `removed` flag can't be undone by Publish.
- **Rich text**: TipTap JSON, `sanitize()` keeps only paragraph, h2/h3, lists, quote, code block, rule, hard break, image (only `/api/assets/<32 hex>`, with alt) and marks bold/italic/strike/code/link (http/https/mailto). `render()` builds HTML escaping every string; links get `rel="nofollow ugc noopener"`. Comments are plain text rendered by `renderComment()` (paragraphs, `code`, fenced code, autolinked URLs).
- **Feeds**: Latest = `firstPublishedAt desc, _id desc`; Top this week = first published in the trailing 7 days (UTC), `votes desc, firstPublishedAt desc, _id desc`. Search = escaped case-insensitive regex over title, excerpt, tags. Offset pagination.
- **Comments**: one reply level (a reply to a reply attaches to its root and notifies the reply's author). Authors edit/delete their own; deleted roots with replies render a placeholder. Max 5,000 chars.
- **Upvotes**: `post_votes._id = postId:userId` → idempotent; no self-votes; counts recomputed from records after each change (never `$inc`). No weighting by usage, plan or verification.
- **Notifications**: `_id = commentId:recipientId`; post author gets "comment", replied-to author gets "reply", one per person, never for your own action, never for upvotes. Text is read live, so removed content never leaks.
- **Rate limits** (`limit()` in `lib/http.ts`, `rate_limits` TTL collection, fixed window): handle checks 120/10 min per IP, claims 10/day, uploads 60/h, projects 120/h, post create 30/h, autosave 1200/h, publish 30/h, comments 30/10 min, votes 120/10 min, reports 20/h.
- **Community ban** (`communityBanned`) blocks writes only; it never changes usage flags or ranking. Writing requires a handle (`requireAuthor`).

---

## 5B. Rankings (`lib/rankings.ts`, `lib/rankings-api.ts`, `components/Rankings*.tsx`, `/rankings`)

Design: claude.ai artifact `U3j4XRUvP1Buz3upNJj2fT` ("Agent Usage Rankings"). Inspired by OpenRouter's rankings, but with two signals side by side on every row: **community votes** and **usage share** from reported tokens.

- **Boards**: Models (`/rankings`, categories Best paid · Best open source · Best value, plus an 8-week stacked chart of each model's share of reported tokens) and Coding tools (`/rankings/tools`, filter CLI / Editors / Routers / Open source). "Builders" tab = `/leaderboard`. Period: this month (votes this UTC month, tokens this calendar month) or all time.
- **Votes**: one per category per account per UTC month (`ballot_votes._id = month:category:userId`, changing a pick rewrites it), optional 140-char reason shown on the entry page. Needs a handle (`requireAuthor`). Never weighted by tokens, plan or verification. Order: votes, then usage share, then name — so a board with no votes yet reads as real usage, with a "Cast the first vote" banner.
- **Category membership** (`inCategory`): paid = proprietary models, open = open-weight models, value = any model, tool = tools.
- **Usage share**: each entry's tokens / all reported tokens in the period. Models match by `aliases` against `modelKey(record.model)`, which strips provider prefixes, `:cloud`, `-thinking…`, date and effort suffixes and turns dots into dashes (`glm-5.2:cloud` → `glm-5-2`). Tools match by provider. "Builders" = distinct users. OpenRouter has no provider, so it shows "Counted under the tool that called it".
- **Adding**: anyone with a handle can add a model or tool (`/rankings/add`): name, maker, weights (models) or kind + open source (tools), required official **https** link, optional price per 1M. Live immediately with "New" and "Added by @handle" for 14 days. Duplicates blocked by `nameKey` (case/spacing/punctuation-insensitive); 3 additions per account per day. Report on the entry page → `reports` with `targetType: 'entry'`; admin `remove` sets `removed`.
- **Seed**: `SEED` in `lib/rankings.ts` is upserted on first use (`ensureBallot`, `$setOnInsert`, never overwrites): the models and tools real users already report in production (Claude Opus 5.5 / 5 / Sonnet 5.5 / 5 / Fable 5.2 / 5.1 / Haiku 5.5 / Opus 4.8, GPT-6.3 Astra, GPT-6.2 Sol, GPT-6.1 Sol, GPT-6 Astra, GPT-5.6 Sol, Gemini 4 Argon, Grok 4.6, Composer 2.5, GLM-5.2, Kimi K2.7 Code / K2.6, MiniMax M3, DeepSeek V4 Pro, Qwen4, Qwen3.5; Claude Code, Codex CLI, Cursor, OpenCode, Pi, Gemini CLI, Muse Code, OpenRouter). Prices are left empty rather than guessed. **No votes are seeded**: votes are only ever real.
- **API**: `GET /api/rankings?category&period&sort`, `GET /api/rankings/ballot` (session), `PUT /api/rankings/votes {category, entryId, note}`, `DELETE /api/rankings/votes/:category`, `GET /api/rankings/entries/check?kind&name`, `POST /api/rankings/entries`.

## 5C. Toolkit (`lib/toolkit.ts`, `lib/toolkit-api.ts`, `components/ToolkitClient.tsx`, `/toolkit`)

Design: claude.ai artifact `VpLmotKQCw1SQZPHphFYby` ("Agent Usage Tools Directory"). A directory of tools that make coding agents better (skills, MCP servers, harnesses…), separate from Rankings' "Coding tools" board, which ranks the agents themselves.

- **Eight fixed categories** (`TOOL_CATEGORIES`): Product building · Token optimization · Context and memory · Skills and workflows · Security and testing · Harness and evals · Browser and computer use · MCP and integrations. Every tool is in exactly one. Changing the list is a code change, never user input.
- **Pages**: `/toolkit?cat&sort=top|new&q` (category sidebar with counts, search over name/summary/repo, Top = votes then newest, New = newest), `/toolkit/:id` (install command with Copy, works-with, reasons left with upvotes, others in the category, "Upvoted by the same people", report), `/toolkit/add?cat` (noindex).
- **Votes**: one per tool per account, toggled (`toolkit_votes._id = toolId:userId`), optional 140-char reason; a plain upvote (no `note` in the body) keeps an existing reason. Needs a handle. `toolkit.votes` is recounted with `countDocuments` after every vote. No monthly reset.
- **Adding**: anyone with a handle. Required **https** link, name 2–40, one-line summary 10–140, one category; optional license, works-with (from `AGENTS`), install command (shown as text, never run). One listing per `linkKey` (GitHub links normalize to `github.com/owner/repo`, others to host + path; unique index), including removed ones. GitHub links pre-fill name, description and license from the GitHub API (unauthenticated, cached per process). 3 additions per account per day. `New` for 14 days; "Added by @handle". Report → `reports` with `targetType: 'tool'`; admin `remove` sets `removed`.
- **Seed**: `TOOL_SEED` upserted on first use (`ensureToolkit`, `$setOnInsert`), credited to the profile with handle `SEED_HANDLE` (`piash`) when it exists: Graphify, Harness², REA, OpenMuse, Superpowers, Ponytail, Cloudflare security audit, Anthropic skills, Karpathy guidelines. Summaries and install commands come from each README. No votes are seeded.
- **API**: `GET /api/toolkit?cat&sort&q`, `GET /api/toolkit/check?link` (session; `{duplicate, prefill}`), `POST /api/toolkit`, `PUT /api/toolkit/:id/vote {note?}`, `DELETE /api/toolkit/:id/vote`.

---

## 6. Data model — `lib/db.ts`

| Collection | Document | Indexes |
|---|---|---|
| `profiles` | `_id` (Better Auth user id), `email`, `displayName`, `country` (null until onboarding), `isPublic` (= usage is public), `createdAt`, `deletedUsageAt?`, `verified?: {claude?,codex?,cursor?: Verification}`, `flags?: Flag[]`, `handle?`, `profession?` (key from `lib/professions.ts`, `''` = none), `goal?`, `headline?`, `about?`, `location?`, `links?[]`, `communityBanned?` | `email`, `handle` unique (partial) |
| `devices` | `_id` uuid, `userId`, `name`, `version`, `tokenHash` (sha256), `pairedAt`, `lastSync`, `revoked` | `tokenHash` unique, `userId` |
| `records` | `_id` = `<deviceId>:<event_id>` (or `cursor:<user>:<model>:<date>`), `userId`, `deviceId`, `provider`, `model`, `family`, `date` (UTC YYYY-MM-DD), `input`, `cached`, `output`, `total`, `cacheWrite?` (subset of input, CLI 0.7+), `verified?`, `requests?`, `maxContext?`, `maxOutput?`, `digest?`, `firstSeenAt?`, `live?` | `{userId,date}`, `date`, `{date,live}` |
| `cli_logins` | `_id` = sha256(deviceCode), `userCode` (`XXXX-XXXX`, no vowels), `deviceName`, `version`, `status`, `userId?`, `expiresAt` | `userCode` unique, `expiresAt` TTL |
| `claims` | `_id` = hashed provider account, `userId` | — |
| `id_fingerprints` | `_id` = 16-hex request hash, `userId`, `deviceId`, `provider`, `date` | `userId` |
| `projects` | `_id` (8-char id), `userId`, `name`, `status` (shipped / in-progress / prototype), `summary`, `problem`, `role` (solo / lead / contributor), `tools[]`, `liveUrl`, `repoUrl`, `screenshot {assetId, alt}`, `shippedAt` (YYYY-MM), `order`, `createdAt` | `{userId, order}` |
| `posts` | `_id`, `authorId`, `draft {title, body: RichDoc, cover, coverAlt, tags[], projectId}`, `version`, `published {title, html, excerpt, cover, coverAlt, tags, projectId, slug, readMins} \| null`, `publishedVersion?`, `status` (draft / published / unpublished), `removed?`, `firstPublishedAt`, `publishedAt`, `createdAt`, `updatedAt`, `votes`, `comments` | `{status, firstPublishedAt, _id}`, `{status, firstPublishedAt, votes}`, `{authorId, updatedAt}` |
| `comments` | `_id`, `postId`, `authorId`, `parentId` (root or null), `body`, `createdAt`, `editedAt?`, `deleted?`, `removed?` | `{postId, parentId, createdAt}` |
| `post_votes` | `_id = postId:userId`, `postId`, `userId`, `createdAt` | `userId` |
| `notifications` | `_id = commentId:recipientId`, `recipientId`, `type` (comment / reply), `postId`, `commentId`, `actorId`, `createdAt`, `readAt?` | `{recipientId, createdAt}` |
| `reports` | `_id = type:target:reporter`, `targetType`, `targetId`, `reporterId`, `reason`, `note`, `status` (open / removed / dismissed), `createdAt`, `resolvedAt?` | `{status, createdAt}` |
| `rate_limits` | `_id = key:action:window`, `n`, `expireAt` | TTL |
| `assets.files` / `assets.chunks` | GridFS: `_id` = random 32-hex, `metadata {userId, type}` | GridFS defaults |
| `ballot` | `_id` (slug), `kind` (model / tool), `name`, `nameKey`, `maker`, `link`, `weights?`, `toolKind?`, `openSource?`, `aliases?[]`, `provider?`, `priceIn?`, `priceOut?`, `addedBy` (null = seeded), `createdAt`, `removed?` | `{kind, nameKey}` unique |
| `ballot_votes` | `_id = month:category:userId`, `month`, `category`, `entryId`, `userId`, `note`, `createdAt`, `updatedAt` | `{month, category, entryId}`, `{entryId, month}` |
| `toolkit` | `_id` (slug), `name`, `link`, `linkKey`, `repo` (`owner/repo` or null), `cat`, `summary`, `works[]`, `license`, `install`, `votes`, `addedBy`, `createdAt`, `removed?` | `{linkKey}` unique, `{cat, votes}` |
| `toolkit_votes` | `_id = toolId:userId`, `toolId`, `userId`, `note`, `createdAt` | `{toolId, createdAt}`, `{userId}` |
| Better Auth | `user`, `session`, `account`, `verification` | managed by Better Auth |

`Verification`: `{account, plan, emailMatches, verifiedAt, note?, weeklyPct?, claudeTokens7d?, tokensPerPct?}` (account hash never sent to clients).

---

## 7. Metric definitions

- **Tokens** = input + cached input + output. Cache writes count as input; cache reads as cached; reasoning/thoughts as output. Cached tokens are not counted twice. Matches CodexBar (validated: 30-day Claude total 4.611B vs CodexBar 4.607B on the owner's logs).
- **Profiles everyone can open** (Dec 2026): usage is public by default (new profiles start `isPublic: true`; accounts made before Dec 16 keep the setting they had). The switch lives on Privacy and, as **Profile visibility**, on Profile and projects (`components/DashboardProfile.tsx`). Someone who uploads usage without ever picking a handle (CLI-only sign-up) gets one from their name on their first upload (`ensureHandle()` in `lib/community-api.ts`, `autoHandle()` in `lib/community.ts`; `-2`, `-3`… when taken), so every leaderboard row links to a profile; they can change it later.
- **Code leaderboard** (Dec 2026): a third tab, **Tokens | Water | Code** (`?board=code`), ranked by **lines shipped with agents**: per person and day, min(lines agents wrote, lines committed), capped at `CODE_DAY_CAP` (3,000), counted only for days whose line counts first arrived within the live window (`code_days.firstSeenAt` vs `LIVE_WINDOW_HOURS`, so backfilled history never scores). Columns: shipped, lines per 1M tokens, committed · % AI, tokens. Same standing rules as the token board (new/review accounts sit below it). The dashboard checklist gains an **Update to show your code** step while any active device runs a companion older than 0.8.
- **Code on profiles** (Dec 2026, CLI 0.8): a **Code** card on the Usage tab, same period tabs as By model: lines committed, share written by agents (`aiShare()`, capped at 100%), lines agents wrote, commits. The CLI's `collectCode()` counts agent edits from the logs it already reads and runs read-only `git log --numstat` only in folders those logs name, filtered to each repo's `user.email` (`gitCommits()`; lockfiles/build output/vendored code and commits over 5,000 added lines skipped; commits deduped by hash). Uploaded as `code: [{ date, ai_lines, commit_lines, commits }]` on `/api/ingest`, stored per device+day in `code_days`, summed by `codeSum()`. Only days since the oldest agent log are sent. Self-reported and not ranked; `--no-code` turns it off. Also shown (never sorted on): a **Code** column on the leaderboard (lines committed in the board's period + `% AI`, from `Dev.c` summed in `devsFor()`), and on public profiles a header line `codeLine()` ("7.1K lines committed this week · ~89% written by agents", links to the Code card) that is also added to the share text and the link-preview description. Known ceiling: one repo cloned on two synced devices counts its commits twice.
- **Recent models on profiles** (Dec 2026): the Usage tab's **By model** table has Today / 7 days / This month / All time (`?models=day|week|month|all`, default Today, falling back to 7 days, the month, then all time when empty) and a **Last used** column (Today / Yesterday / date), from `stats().byModel` built by `modelRows()` in `lib/data.ts`. Names via `modelName()`, raw id beside it when different. Fresh as of the last sync (every 30 minutes with auto-sync); only usage the companion can read locally shows up (chat apps and cloud sessions don't write local logs).
- **Share links** (Dec 2026): every Share button (`components/PublicProfileShare.tsx`) opens a menu of X, LinkedIn, Facebook, Reddit, WhatsApp, Copy link and the system share sheet ("More options…"), rather than the OS sheet alone, which on desktop lists Mail/Notes but no social networks. Links point at the Usage tab only when usage is public (`sharePath()`), never at a page that would dead-end.
- **API value** (`lib/usage-value.ts`) = what the tokens would cost at published per-token prices, never a bill (subscriptions, free tiers, discounts excluded). Per model: fresh input × input rate + cache writes × write rate + cache reads × read rate + output × output rate. `LIST_PRICES` holds Anthropic list prices (cache write = 1.25× input, the 5-minute rate; `PRICES_CHECKED`), keyed by `priceKey()` (Rankings' `modelKey` after stripping `[1m]`). Models without a full set of rates are left out of the total and listed. Records without `cacheWrite` from Claude/Pi/OpenCode are "unsplit": their writes are priced as input and the value is labelled **Estimate**. Personal rates override list prices in the owner's dashboard only; public profile and share cards always use list prices.
- **Saved by caching** = cache reads × (input rate − read rate).
- **Water, estimated** (method v1, Nov 2026) = output-equivalent tokens (output × 1 + input × 0.2 + cache write × 0.25 + cache read × 0.01, Opus price ratios as a compute proxy) × mL per 1K: cooling 0.65 (Google 2025), cooling + power 34 (Li et al. 2023), full lifecycle 112.5 (Mistral 2025). **Shown only as a range** (`waterRange()`: cooling low to lifecycle high, e.g. `63–10,980 L`), never one total, on the dashboard, `/water`, public profile, share card and water board; changes get a dated note on `/water`.
- **Days are UTC.** CodexBar uses local days, so "today" differs by the timezone offset.
- **Periods** (`periodRange` in `lib/data.ts`): `day` = today UTC, `week` = last 7 days incl. today, `month` = calendar month to date, `all`.
- **Model family** (`modelFamily`): `claude-opus|sonnet|haiku|fable`, `gpt`, `gpt-mini`, `gpt-nano`, `openai-o`, `gemini-pro|flash`, otherwise leading letters (`kimi`, `glm`, `qwen`, `minimax`, `deepseek`, …). Profile model breakdown shows raw model IDs.
- **Rank** = position on `board()` among ranked public profiles (+ sample devs in dev), global or within country.
- **Number format** (`compact`): CodexBar style — `4.6B`, `182M`, `13.7M`, `950K`; one decimal below 100, none above; `999.96M → 1B`. Exact values in `title` tooltips. The share card's terminal style keeps full digits on purpose.
- **Sample data**: 12 demo developers (`sampleDevs`), on in development, off in production unless `SAMPLE_DATA=1`.

---

## 8. Design system

Origin: the "Agent Usage" design system (`project/ds/agentusage/tokens.json` on the design canvas). Implemented as CSS custom properties in `app/globals.css`. Use tokens, never new hex values, in UI code.

### 8.1 Color palette

| Token | Hex | Role | Contrast |
|---|---|---|---|
| `--bg-page` | `#F8FAFC` | Cool white page canvas | — |
| `--bg-card` | `#FFFFFF` | Cards, table, dialogs | — |
| `--bg-subtle` | `#F1F5F9` | Table header, code blocks, disabled fills, segmented control track | — |
| `--ink` | `#111827` | Headings, every number | 17.7:1 on card |
| `--ink-muted` | `#475569` | Descriptions, labels, table meta | 7.6:1 on card |
| `--ink-faint` | `#64748B` | Disabled labels, placeholders only | 4.8:1 on card |
| `--accent` | `#4F46E5` | Indigo: primary buttons, selected filters, links, focus ring, chart bars | 6.3:1 |
| `--accent-hover` | `#4338CA` | Hover/pressed primary, link hover, "(you)" text | 7.9:1 with white |
| `--accent-soft` | `#EEF2FF` | Selected filter fill, current-user row, avatar | — |
| `--on-accent` | `#FFFFFF` | Text on accent | — |
| `--connected` | `#0F766E` | Deep teal: connected/synced, verified, success, Codex bars | 5.5:1 |
| `--connected-soft` | `#F0FDFA` | Success/verified badge fill | — |
| `--partial` | `#B45309` | Amber: partial, stale, review, self-reported (always with a word) | 5.0:1 |
| `--partial-soft` | `#FFFBEB` | Warning badge fill | — |
| `--danger` | `#B91C1C` | Disconnect / Delete only | 6.5:1 |
| `--border` | `#E2E8F0` | Card outlines, dividers (decorative) | — |
| `--border-control` | `#8492A6` | Inputs, selects, secondary buttons | 3.2:1 (control boundary) |

Brand mark (favicon, Apple icon, share card): tile `#4F46E5`, bars `#FFFFFF`, `#C7D2FE`, `#5EEAD4`. Header logo (`Logo` in `Shell.tsx`): bars `#4F46E5`, `#111827`, `#0F766E`; `mono` variant uses `currentColor` at 100/75/50%.

Share-card palettes (`PALETTE`, `FRAMES` in `lib/data.ts`):
- dark: bg `#111827`, text `#E2E8F0`, muted `#94A3B8`, key `#A5B4FC`, num `#5EEAD4`, str `#FCD34D`, rule `#1F2937`, dots `#475569`
- light: bg `#FFFFFF`, text `#111827`, muted `#475569`, key `#4338CA`, num `#0F766E`, str `#B45309`, rule `#E2E8F0`, dots `#CBD5E1`
- frames: indigo `#4F46E5` / teal `#0F766E` (white footer), plain `#E2E8F0` (ink footer)

Usage-value chart ramp (`--viz-1..4` in `globals.css`), light to dark in order of price per token: cache read `#C7D2FE`, input `#818CF8`, cache write `#4F46E5`, output `#312E81`. One hue so the darkest segment is always the priciest kind; every segment is also named in the legend and the bars' `aria-label`.

Overlay: `rgba(17,24,39,.55)` dialog backdrop.

### 8.2 Typography
- Families: **IBM Plex Sans** (UI, `--sans`), **IBM Plex Mono** (numbers, code, `--mono`) and **IBM Plex Serif** (post titles and bodies, `--serif`, 400/600 + italic), loaded with `next/font/google`.
- Reading column (`.article`): ~720 px, serif 20/32 (18/30 on phones), sans h2 26/34 and h3 21/28, mono code blocks on `--bg-subtle`. Share card uses bundled `.woff` files in `assets/` (OFL).
- Scale (design system): display 40/46 600 −0.02em (homepage hero is 44/50) · title 28/34 600 · heading 18/26 600 (cards use 16–17) · body 15/24 · label 13/18 500 · caption 12/16 · stat (mono) 32/38 500 (profile uses 30/36) · figure (mono) 14/20 500, tabular, right-aligned · code (mono) 13/20.

### 8.3 Spacing, radius, elevation
- Spacing: 4 · 8 · 12 · 16 · 24 · 32 · 48 (cards pad 20–24, sections gap 24, page gutter 40 → 16 on mobile).
- Radius: 6 inputs/code · 10 buttons · 14 cards · 999 pills/badges/dots · 16 dialog.
- Shadow: `--shadow-card` only; never stronger.

### 8.4 Components (CSS classes)
`.card`, `.btn` + `.btn-primary|secondary|ghost|plain|danger|danger-outline` + `.btn-sm`, `.chip` (toggle pill, `aria-pressed`), `.tag`, `.menu`/`.menuitem`, `.textarea`, `.article` (post body), `.comment-body`, `.av` (coloured initials avatar; colour from `avatarColor(userId)`), `.serif`, `.label`, `.sr-only`, (min height 44 / 36), `.badge` + `.b-neutral|b-connected|b-partial|b-accent`, `.dot`, `.field`/`.field-label`, `.select`/`.input` (`.set` = active filter), `.tbl` (+ `tr.me`), `.num`, `.code`, `.navlink`(`.on`), `.cta-dashed`, `.avatar`, `.seg` (segmented control), `.dialog` (native `<dialog>`), layout helpers `.page`, `.grid .g2…g5`, `.row`, `.col`, `.grow`, `.scroll-x`, responsive `.hide-sm`, `.wrap-sm` (≤ 900px), `.footer`, `.prose`.

### 8.5 Rules
- Accessibility: real `<button>`/`<a>`/`<label>`; focus ring 2px accent; touch targets ≥ 44px; text ≥ 4.5:1; status colors always paired with words.
- Copy: plain, specific, no hype; never invent stats; "locally reported" caveats stay visible; privacy promises must match the code.
- No emoji in UI; icons are inline stroke SVG.

---

## 9. Code map

```
app/                     Next.js routes (pages are thin wrappers around components/)
  api/[...path]/route.ts   → lib/server.ts handle()  (GET/POST/PATCH)
  api/auth/[...all]/route.ts → Better Auth handler
  layout.tsx               fonts, metadata (metadataBase, OG, Twitter), <Shell>
  globals.css              design tokens + component classes
  icon.svg favicon.ico apple-icon.tsx opengraph-image.tsx twitter-image.tsx brand-mark.tsx
  page.tsx leaderboard/ profile/ onboarding/ signin/ cli/ privacy/ terms/
components/              Client components: Shell (header/footer/useMe/Logo/PKG), Home, SignIn, Onboarding,
                         CliApprove, Leaderboard (LiveBadge, VerifiedBadge), Profile, ShareDialog
lib/
  usage-value.ts         Shared by server + UI: usageOf(), LIST_PRICES, summarize() (API value, cache savings), water method, usd()/fmtLitres()
  data.ts                Shared by server + UI: providers, families, periods, board(), sampleDevs(), compact(), snapshot()
  server.ts              Usage API routes + dispatcher handle(), standing(), devsFor(), stats() (exported), me()
  community-api.ts       Identity + Community routes (spread into the dispatcher) and server read functions for pages:
                         feed(), postsBy(), postPage(), discussion(), notificationList(), projectsOf(), handleStatus()
  community.ts           Pure rules: handles, slugify, TAGS/TOPICS, GOALS, feedQuery(), commentRecipients(), dates, avatars
  richtext.ts            sanitize()/render() for TipTap JSON, excerpt(), readMinutes(), renderComment()
  http.ts                fail/json/body, sessionProfile/requireProfile/requireAuthor/requireAdmin, limit(), newId()
  trust.ts               LIMITS, checkUpload(), readEvidence(), usageRatioOutlier(), verifyCodex/Claude/Cursor()
  client-integrity.ts    clientHash(), untar(), publishedHash(), checkClient(), versionLess()
  db.ts                  Mongo client (globalThis-cached), collection types, ensureIndexes()
  auth.ts / auth-client.ts  Better Auth server/client
  api.ts                 Client fetch helper + response types
  *.test.ts              node --test
cli/                     npm package (no dependencies): bin.js, collect.js, autosync.js, README.md, *.test.js
assets/                  IBM Plex Sans .woff (400/600) + licence, for the share card
docs/PRODUCT.md          this file
Dockerfile               multi-stage, `output: 'standalone'`, port 5199
```

## 10. Conventions
- **Shared logic lives in `lib/data.ts`** and is imported by both server and UI; keep it framework-free (tests run it with plain Node type stripping, so relative imports use `.ts`).
- **One API dispatcher** (`routes` array in `lib/server.ts`, which spreads `communityRoutes` from `lib/community-api.ts`) — add endpoints there, not new route files. Server-rendered pages read Mongo through the exported read functions instead of calling the API. Errors: `fail(status, msg)`; responses `json()` with `no-store`.
- **CLI has zero dependencies** and runs on Node ≥ 22.13; readers call `add(model, ts, input, cached, output, id)` once per request.
- Comments mark deliberate shortcuts with `ponytail:` and state the ceiling + upgrade path.
- **Never render user text as HTML** except the output of `render()` / `renderComment()`.
- Tests: `npm test` (lib + cli, 41 tests). Typecheck: `npm run typecheck`. Build: `npm run build`.
- Never put secrets in code or the repo; production secrets live only in the host's environment.
- Next.js 16 differs from older versions — read `node_modules/next/dist/docs/` before using new APIs (see `AGENTS.md`).

## 11. Configuration
Required in production: `MONGODB_URI`, `MONGODB_DB`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (public URL; also used in CLI login links and `metadataBase`), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Optional: `ADMIN_TOKEN`, `SAMPLE_DATA`, all `LIMITS` envs (§5.2), `MIN_CLIENT_VERSION`. Dev only: `AUTH_DEV_LOGIN=1`. Template: `.env.example`. Production currently sets: MONGODB_URI, MONGODB_DB, BETTER_AUTH_SECRET, BETTER_AUTH_URL, ADMIN_TOKEN, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET.

## 12. Deployment and operations
- **Deploy**: merging to `main` triggers a Docker build of the `Dockerfile` on the host. Keep the origin reachable only through Cloudflare (firewall 80/443 to Cloudflare IP ranges, or a Cloudflare Tunnel): `clientIp` trusts `cf-connecting-ip`. Host-specific details (IDs, IPs, panels) stay out of this repo.
- **Database**: internal only, never exposed on a public port.
- **Google OAuth**: a dedicated production client with origin + `/api/auth/callback/google`; privacy/terms links on the consent screen.
- **Release the CLI**: bump `cli/package.json`, `npm login` (sessions expire ~2h), `cd cli && npm publish`. Users refresh auto-sync with `npx agentusage-cli@latest autosync on`.
- **Review flags**: `GET /api/admin/flagged`, `POST /api/admin/users/<id>/clear-flags` with `Bearer $ADMIN_TOKEN` (value in the host's environment).
- **Local dev**: Mongo replica set on :27018 (`docker run -d --name agentusage-mongo -p 27018:27017 mongo:8 --replSet rs0 --bind_ip_all` + `rs.initiate`), `.env.local` with `AUTH_DEV_LOGIN=1`, `npm run dev` (port 5199), CLI `node cli/bin.js login --server http://localhost:5199`.

## 13. Decisions and rationale
- **Local logs, not provider APIs, for usage.** Works for subscription users with no credentials; provider APIs only report quota % (Claude/Codex OAuth) or need admin keys. Only Cursor exposes per-request tokens, so Cursor is server-fetched.
- **CodexBar as reference, not a dependency.** Of its 87 providers only those with local token history were adopted; quota/cookie-only providers were rejected (no token counts, would require handling credentials). Grok (context-size estimate), Antigravity (third-party cache) and MiMo (rolling totals) were skipped.
- **Provider = coding tool**, model = vendor model, filtered by family — Pi/OpenCode run many vendors' models.
- **Next.js + MongoDB** (owner's choice) replaced the first Vite + JSON-file prototype. One catch-all API route keeps the server in a single file.
- **Better Auth** (stable, Mongo adapter) over Auth.js v5 beta. Runs **without transactions** (`mongodbAdapter(db)` without `client`) because Dokploy's Mongo is standalone.
- **Device authorization flow** (`login`) replaced copy-paste pairing codes; works headless by opening the link elsewhere.
- **Auto-sync via OS schedulers running a private copy** so it survives npx cache clears; no self-update yet.
- **Package name** `agentusage-cli` (unscoped): `agentuse`, `agentusage` and the whole `@agentusage` scope belong to other projects (the scope since March 2026, so `@agentusage/cli` can never be ours), npm blocked `agent-usage` for similarity, and the first name `@piash.tanjin/agent-usage` put a person's name in every command. `lib/client-integrity.ts` looks up a version under the new name first, then the old one. The package has a single bin (`agentusage`) because `npx agentusage-cli` needs one to run.
- **Separate production OAuth client** because the existing client had the maximum two secrets and is in use elsewhere.
- **Binary SHA check is only a tripwire**: anything self-reported by the client can be forged and the API can be called directly; evidence + digests + fingerprints + provider cross-checks are the real controls.
- **Everyone ranked by default**, with trust badges and a trust filter (owner's choice) rather than hiding self-reported users.
- **Claude cross-check only at `verify`** (owner's choice) — no recurring token handling.
- **UTC days and calendar months** for a global leaderboard; CodexBar's local 30-day view explains any visual differences.
- **CodexBar-style compact numbers** (owner's request).
- **v2 order** (owner's choice): Identity + Community first, then Portfolio on `{handle}.agentusage.app` (owner chose subdomains over paths), then Launches.
- **TipTap** for the post editor (the only new dependency, pinned 3.31.4): a reliable Medium-style editor on raw `contenteditable` would be a lot of fragile code. Bodies stay structured JSON so the server can allowlist them; no user HTML is stored.
- **Images in MongoDB GridFS**, not R2, to avoid new infrastructure at this size; random 128-bit ids keep draft images unguessable. Move to R2 when storage grows.
- **Public pages are server components** reading Mongo directly (real HTML, Open Graph, indexable posts); interactive parts are client islands calling `/api`.
- **Counts recomputed from records** after each vote/comment instead of `$inc`, so retries and races can't drift them.
- **No following, bookmarks, email digests or comment votes** in the first community release (blueprint §19).
- **Toolkit has fixed categories** (owner's request): eight broad buckets keep the directory browsable; people add tools but can't invent categories. It lives at `/toolkit`, not under Rankings, because Rankings' "Coding tools" already means the agents themselves.
- **Rankings show votes and usage together** (owner's request, OpenRouter-inspired): votes say what people recommend, usage says what they run. The ballot is seeded only with entries real usage already shows, and anyone can add new models with their name on them; votes are never seeded.
- **Countries**: the full ISO 3166-1 list (generated from `Intl.DisplayNames`) replaced the first 10, which blocked sign-up for everyone else.
- **API value, not cost** (owner: "everything is free"): most people pay by subscription, so the number is what the usage would cost at list prices and says so everywhere. Editable rates (owner's request) because prices change; they stay in the browser so public numbers stay comparable.
- **Cache writes as a subset of input**, not a new digest scheme: old days keep their digest, so the 0.7 collector can backfill the split without false `history-rewrite` flags.
- **Water is a range, with no single total** (feedback on the launch post, Nov 2026): the studies differ ~170× and the token weights are a price-ratio proxy, so one headline number looked more solid than it is. The water board's order depends only on the weights, not on which study is right. The water leaderboard (owner's request) ranks by **efficiency**, water per token, lowest first, never by most litres, which would mirror the token board and reward waste. `devsFor()` sums output-equivalent tokens per provider|family alongside tokens (`Dev.w`), so the ratio follows every filter. It groups records per model too (`Dev.m`, `provider|family|model`), so `board()` can name each row's top model under the same filters.
- **Professions are a code list, not free text** (Dec 2026): one file, `lib/professions.ts` (key, label, search words, 16×16 stroke icon path), so contributors add one with a one-line PR and `lib/professions.test.ts` checks the format. Optional: picked in onboarding step 2 or Dashboard → Profile; keys are stored, so never rename one.
- **New profiles start with usage public** (`isPublic: true`; owner's choice, Dec 2026, reversing "private until turned on"): the product is the leaderboard. Ranking still needs a country, and the onboarding switch and Privacy hide it any time.
- **Leaderboard-first entry** (owner's choice, Dec 2026): the landing page and onboarding push connecting the CLI, but connecting stays skippable (Skip for now) so nobody is locked out of Community or their profile.

## 14. Known issues and open threads
- `MIN_CLIENT_VERSION` not yet set in production (set to `0.5.0` once users have refreshed auto-sync).
- Auto-sync copy doesn't self-update; users must re-run `autosync on` after releases.
- Leaderboard aggregates raw records per request — add a pre-rolled summary collection when slow.
- No rate limiting on `/api/cli/start` and `/api/ingest` (use Cloudflare/Traefik rules).
- Handle changes don't redirect old `/u/` links. Moderation is API-only (no moderator page). Feed search is a regex scan and pagination is offset-based (fine for thousands of posts).
- Site fonts are fetched from Google at build time (one transient build failure); bundling them would remove that dependency.
- Gemini CLI and Muse readers are tested on fixtures only; Claude/Cursor verification relies on undocumented endpoints.
- Possible additions discussed: "Today" and "Last 30 days" cards in the visitor's timezone; admin UI for flags.

## 15. Current state (2026-10-16)
- Live at https://agentusage.app with valid certificates, Google sign-in in production, favicon and link previews.
- CLI 0.5.0 published; owner's Mac signed in with launchd auto-sync (refresh to 0.5.0 pending).
- Verified: 26 unit tests; tamper drills (physics, edited history, copied logs across devices/accounts, modified client, outdated client 426, genuine npm client, device cap, trust tiers); owner's real logs pass all rules twice with no false flags; live site totals match local logs (differences = time since last sync); collector matches CodexBar within 0.1%.

## 16. Glossary
- **Companion / CLI** — the npm package that reads local logs and uploads counts.
- **Device** — one signed-in companion install (its own upload token).
- **Record** — one tool + model + UTC day of counts from one device.
- **Evidence** — `requests`, `max_context`, `max_output`, `digest`, `ids` sent with a record.
- **Live** — usage uploaded within the live window with evidence (or provider-verified); otherwise **backfill** / self-reported history.
- **Standing** — ranked, new (probation) or review (flagged).
- **Verification** — proof of a Claude / ChatGPT / Cursor account (+ Cursor token import).
