# agentusage-cli

The open-source companion for **Agent Usage**, a public leaderboard of AI coding-agent token usage. It reads token counts from your coding tools' local logs and uploads **daily totals per tool and model — never prompts, code, file paths or credentials**.

```sh
npx agentusage-cli login
```

That's the whole setup: it opens the Agent Usage website so you can approve this device, uploads your history, and offers to keep syncing automatically in the background. Nothing to host, no database, no config.

Prefer a permanent command? `npm i -g agentusage-cli`, then use `agentusage …`.

Used the old package `@piash.tanjin/agent-usage`? Your login and auto-sync keep working. Run `npx agentusage-cli@latest autosync on` once to move to the new name.

Requires Node.js 22.13 or newer.

## How it works

1. `login` prints a short code and opens the website. Sign in with Google, check the code matches, click **Approve**. On a machine without a browser, open the printed link on any other device.
2. The CLI receives its own upload credential (stored in `~/.agent-usage/config.json`, mode 0600) and uploads your history.
3. Say yes to auto-sync and it syncs every 30 minutes using your OS's own scheduler, with no terminal left open:
   - **macOS**: a launchd agent (`~/Library/LaunchAgents/app.agentusage.sync.plist`)
   - **Linux**: a systemd user timer (`agentusage-sync.timer`), or a cron entry where systemd isn't available
   - **Windows**: a Task Scheduler task (`AgentUsageSync`)

   The job runs a private copy of the CLI in `~/.agent-usage/app`, so it keeps working after npx clears its cache. Its output goes to `~/.agent-usage/autosync.log`.

## Commands

| Command | What it does |
|---|---|
| `login [--name DEVICE] [--only a,b] [--no-code] [--no-browser]` | Sign in through the browser, upload your history, offer auto-sync. `--only` limits which tools are read and is remembered; so is `--no-code` (no line counts, see below). |
| `sync` | Upload daily token counts now. |
| `autosync on\|off\|status [--every MIN]` | Background sync with your OS scheduler (default every 30 minutes). |
| `watch [--every MINUTES]` | Keep syncing in this terminal instead of in the background. |
| `preview` | Print exactly what would be uploaded. Nothing is sent. |
| `status [--period YYYY-MM\|all]` | Your local totals by tool and model, plus sign-in and auto-sync state. No network. |
| `verify [claude\|codex\|cursor] [--yes]` | Prove you own these accounts (see below). |
| `logout` | Stop auto-sync, revoke this device's credential and delete the local config. |

`sync`, `preview` and `status` also accept `--only claude,codex,…`.

## What it reads

| Tool | Local logs |
|---|---|
| Claude Code | `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`) |
| Codex | `~/.codex/sessions`, `~/.codex/archived_sessions` (or `$CODEX_HOME`) |
| Pi / OMP | `~/.pi/agent/sessions`, `~/.omp/agent/sessions` |
| OpenCode | `~/.local/share/opencode/opencode.db` |
| Muse Code | `~/.local/share/muse/sessions` (or `$MUSE_SESSIONS_DIR`) |
| Gemini CLI | `~/.gemini/tmp/*/chats` |

Tools you don't use are skipped. Counting rules follow [CodexBar](https://github.com/steipete/CodexBar)'s local scanners, so streamed or resumed sessions aren't double counted.

**Cursor** keeps no token logs on disk. Its usage comes only from Cursor itself, through `agentusage verify cursor`.

## What it sends

One record per tool, model and UTC day:

```json
{
  "provider": "claude",
  "model": "claude-fable-5-2",
  "date": "2026-09-29",
  "input_tokens": 18230,
  "cached_input_tokens": 96410,
  "cache_write_tokens": 2104,
  "output_tokens": 4112,
  "requests": 202,
  "max_context": 735256,
  "max_output": 5220,
  "digest": "v1:f41b…d951",
  "ids": ["0032509cffc65a4e", "…up to 20…"],
  "event_id": "c1f0…9a2e",
  "collector_version": "0.5.0"
}
```

- `cache_write_tokens` (0.7+) is the part of `input_tokens` written to the prompt cache, so the site can price it separately; it doesn't change totals.
- `event_id` is a hash of device, tool, model and day, so re-syncing a day replaces it instead of adding to it.
- `requests`, `max_context` and `max_output` are the day's number of API requests and its largest single request and response, so the server can check the totals are physically possible.
- `digest` is a one-way hash over the day's requests. If a past day's logs are edited after syncing, its digest changes and the account is flagged for review.
- `ids` are the first 16 hex characters of SHA-256 hashes of up to 20 request IDs. They reveal nothing about content, and let the server spot the same logs uploaded twice: from two of your devices (counted once) or by two accounts (flagged).

### Line counts (0.8+)

Alongside token records, each sync sends one row per UTC day: `{ date, ai_lines, commit_lines, commits }`.

- `ai_lines`: lines added by your agents' file edits, read from the same logs (Claude Code's Edit/Write results, Codex's `apply_patch` calls).
- `commit_lines` / `commits`: lines you added in your own commits. The CLI runs read-only `git rev-parse`, `git config user.email` and `git log --numstat` only in the folders those agent logs name — it never scans your disk — and keeps commits whose author is that repo's `user.email`. Lockfiles, build output, vendored code and commits adding over 5,000 lines are left out.
- Only days since your oldest agent log are sent, so expired logs don't make agent-written days look hand-written.

No code, file names, repo names, paths or emails leave your machine. Turn line counts off with `--no-code` (remembered when given to `login`). They're shown on your profile, not ranked.

Run `npx agentusage-cli preview` to see your own records before anything is sent.

## Verified accounts

Anyone can edit their local logs, so every number on the board is self-reported unless verified. `verify` proves you own the account behind your usage:

| Account | How | What leaves your machine |
|---|---|---|
| `codex` | The server checks OpenAI's signature on Codex's ID token. | Only the signed ID token, which can't be used to act as you. Your access token is never read. |
| `claude` | The server asks Anthropic once who the login belongs to, then discards it. | Your Claude Code login token, once, after you confirm. |
| `cursor` | The server reads your account and **Cursor's own token counts** from Cursor, then discards the login. | Your Cursor login token, once, after you confirm. |

A verified account can back only one profile. Verified profiles get a badge and skip the 7-day wait before new accounts are ranked.

## Trust and fair play

Logs live on your machine, so the server can't prove they're genuine. It makes cheating hard and visible instead:

- **Physics checks:** no request can exceed a real model's context window or output limit, and a day's tokens must fit in its requests.
- **Edit detection:** each day is committed (`digest`) when it's first synced. Auto-sync makes that within 30 minutes, so editing history later is caught.
- **Live vs. backfill:** usage synced as it happens counts as *live*. History uploaded at first login is shown as self-reported. Keep auto-sync on.
- **Copy detection:** the same request fingerprints from two accounts flag the later one; from two of your devices they're counted once. At most 5 devices per account.
- **Client check:** the companion reports a fingerprint of its own files, and the server compares it with the same version on npm. It only catches casual edits; the checks above are what matter. Very old versions may be asked to update.
- **Claude cross-check:** `verify claude` records how much of your weekly limit Anthropic says you've used, and compares your reported tokens with other verified users on the same plan.

## Files

Everything lives in `~/.agent-usage` (override with `AGENT_USAGE_HOME`):

- `config.json`: this device's upload credential (mode 0600)
- `state.json`: time and result of the last sync
- `app/` and `autosync.log`: the auto-sync copy of the CLI and its log

`logout` removes all of it and the scheduled job.

## License

MIT
