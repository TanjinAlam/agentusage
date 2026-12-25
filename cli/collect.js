// Reads token counts from local coding-agent logs. Only numbers, model ids and dates leave
// this module — never prompts, responses, paths or file contents.
// Counting rules follow CodexBar's local scanners (github.com/steipete/CodexBar) where it has one.
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { basename, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';

const home = homedir();
const dataHome = process.env.XDG_DATA_HOME || join(home, '.local', 'share');

/** Where each source keeps its logs. Tests pass their own. */
export const DEFAULT_DIRS = {
  claude: [process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, 'projects') : join(home, '.claude', 'projects')],
  codex: [join(process.env.CODEX_HOME || join(home, '.codex'), 'sessions'), join(process.env.CODEX_HOME || join(home, '.codex'), 'archived_sessions')],
  pi: [join(home, '.pi', 'agent', 'sessions'), join(home, '.omp', 'agent', 'sessions')],
  opencode: [join(dataHome, 'opencode', 'opencode.db')],
  muse: [process.env.MUSE_SESSIONS_DIR || join(dataHome, 'muse', 'sessions')],
  gemini: [join(home, '.gemini', 'tmp')],
};

export const SOURCES = {
  claude: 'Claude Code',
  codex: 'Codex',
  pi: 'Pi',
  opencode: 'OpenCode',
  muse: 'Muse Code',
  gemini: 'Gemini CLI',
};

function* files(dir, test) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* files(p, test);
    else if (test(e.name)) yield p;
  }
}
const jsonl = (dir) => files(dir, (n) => n.endsWith('.jsonl'));

async function eachLine(file, needles, fn) {
  const rl = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!needles.some((n) => line.includes(n))) continue; // cheap pre-filter; most lines are content
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    fn(d);
  }
}

const n = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

// Each reader calls add(model, timestamp, input, cached, output, id, cacheWrite) once per API request, where
// input = uncached input (incl. cache writes), cached = cache reads, output = output (incl. reasoning),
// id identifies the request (Claude's are Anthropic-generated message IDs; others are local IDs) and
// cacheWrite = the part of input written to the prompt cache (priced differently; 0 where the tool has none).
const READERS = {
  // One line per streamed content block, each repeating the message's usage; resumed sessions
  // copy history into new files. Dedupe globally by message id, last wins.
  async claude(dirs, add) {
    const seen = new Map();
    for (const dir of dirs) for (const f of jsonl(dir)) {
      await eachLine(f, ['"usage"'], (d) => {
        const m = d.message;
        if (d.type !== 'assistant' || !m?.usage || !m.model || m.model.startsWith('<')) return;
        seen.set(m.id ?? d.uuid, { model: m.model, ts: d.timestamp, u: m.usage });
      });
    }
    for (const [id, { model, ts, u }] of seen) {
      add(model, ts, n(u.input_tokens) + n(u.cache_creation_input_tokens), n(u.cache_read_input_tokens), n(u.output_tokens), id, n(u.cache_creation_input_tokens));
    }
  },

  // Running totals per session; take deltas. input_tokens includes cached input.
  async codex(dirs, add) {
    for (const dir of dirs) for (const f of jsonl(dir)) {
      let model = null, prev = null, turn = 0;
      await eachLine(f, ['turn_context', 'token_count'], (d) => {
        const p = d.payload ?? {};
        if (d.type === 'turn_context' && p.model) model = p.model;
        if (p.type !== 'token_count' || !p.info?.total_token_usage) return;
        const t = p.info.total_token_usage;
        const reset = !prev || t.input_tokens < prev.input_tokens || t.output_tokens < prev.output_tokens;
        const u = reset ? (p.info.last_token_usage ?? t) : {
          input_tokens: t.input_tokens - prev.input_tokens,
          cached_input_tokens: (t.cached_input_tokens ?? 0) - (prev.cached_input_tokens ?? 0),
          output_tokens: t.output_tokens - prev.output_tokens,
        };
        prev = t;
        const cached = n(u.cached_input_tokens);
        add(model, d.timestamp, Math.max(0, n(u.input_tokens) - cached), cached, n(u.output_tokens), `${basename(f)}#${turn++}`);
      });
    }
  },

  // Pi / OMP session trees. Forked sessions copy entries, so dedupe by session id + entry id.
  // usage.input excludes cache reads/writes; reasoning is already inside output.
  async pi(dirs, add) {
    const seen = new Set();
    for (const dir of dirs) for (const f of jsonl(dir)) {
      let session = basename(f);
      await eachLine(f, ['"type":"session"', '"usage"'], (d) => {
        if (d.type === 'session' && d.id) { session = d.id; return; }
        const m = d.message;
        if (d.type !== 'message' || m?.role !== 'assistant' || !m.usage) return;
        const key = `${session}:${d.id}`;
        if (seen.has(key)) return;
        seen.add(key);
        const u = m.usage;
        add(m.model, d.timestamp ?? m.timestamp, n(u.input) + n(u.cacheWrite), n(u.cacheRead), n(u.output), key, n(u.cacheWrite));
      });
    }
  },

  // SQLite; each assistant message row carries its step's token counts. json_extract keeps
  // message content out of memory entirely.
  async opencode(dbs, add) {
    let DatabaseSync;
    try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return 'needs Node 22.13+ for SQLite'; }
    for (const file of dbs) {
      if (!existsSync(file)) continue;
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        const rows = db.prepare(`
          SELECT id, json_extract(data, '$.modelID') AS model, json_extract(data, '$.time.created') AS ms,
                 json_extract(data, '$.tokens.input') AS input, json_extract(data, '$.tokens.output') AS output,
                 json_extract(data, '$.tokens.reasoning') AS reasoning,
                 json_extract(data, '$.tokens.cache.read') AS cr, json_extract(data, '$.tokens.cache.write') AS cw
          FROM message WHERE json_extract(data, '$.role') = 'assistant'`).all();
        for (const r of rows) add(r.model, r.ms, n(r.input) + n(r.cw), n(r.cr), n(r.output) + n(r.reasoning), r.id, n(r.cw));
      } finally { db.close(); }
    }
  },

  // Muse Code runtime events. Only completed model turns and automated reviews count;
  // cached/reasoning counters are subsets of input/output. recorded_at is in microseconds.
  async muse(dirs, add) {
    const seen = new Set();
    for (const dir of dirs) for (const f of files(dir, (x) => x === 'session.jsonl')) {
      await eachLine(f, ['model_completed', 'automated_review_completed'], (d) => {
        const ev = d.payload?.event;
        if (d.payload_type !== 'runtime.session' || !['model_completed', 'automated_review_completed'].includes(ev?.kind)) return;
        if (!ev.usage || !d.id || seen.has(d.id)) return;
        seen.add(d.id);
        const u = ev.usage;
        const cached = n(u.cache_read_tokens ?? u.cached_input_tokens ?? u.cached_tokens);
        const model = typeof ev.model === 'string' ? ev.model : ev.model?.model_id;
        add(model ?? 'unknown', Number(d.recorded_at) / 1000, Math.max(0, n(u.input_tokens) - cached), cached, n(u.output_tokens), d.id);
      });
    }
  },

  // Gemini CLI chat recordings (~/.gemini/tmp/<project>/chats/session-*.json).
  // tokens.input includes cached; thoughts are billed as output.
  async gemini(dirs, add) {
    const seen = new Set();
    for (const dir of dirs) for (const f of files(dir, (x) => x.startsWith('session-') && x.endsWith('.json'))) {
      let chat;
      try { chat = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
      for (const m of chat?.messages ?? []) {
        if (m.type !== 'gemini' || !m.tokens || seen.has(`${chat.sessionId}:${m.id}`)) continue;
        seen.add(`${chat.sessionId}:${m.id}`);
        const t = m.tokens, cached = n(t.cached);
        add(m.model ?? 'gemini', m.timestamp, Math.max(0, n(t.input) - cached), cached, n(t.output) + n(t.thoughts), `${chat.sessionId}:${m.id}`);
      }
    }
  },
};

const sha = (s) => createHash('sha256').update(s).digest('hex');
/** How many request fingerprints each daily record carries (for duplicate/copy detection). */
export const ID_SAMPLE = 20;

/**
 * Aggregates to one record per source + model + UTC date.
 * Returns { records, found } where found maps each source to how many records it produced
 * (or a string explaining why it was skipped).
 *
 * Besides totals, each record carries evidence the server checks for plausibility:
 * requests, max_context / max_output (largest single request), digest (a commitment to the
 * day's exact requests, so later edits are detectable) and ids (a deterministic sample of
 * hashed request IDs, so copied logs are detectable). No IDs or content leave in the clear.
 */
export async function collect(dirs = DEFAULT_DIRS, only = Object.keys(READERS)) {
  const agg = new Map();
  const found = {};
  for (const provider of only) {
    if (!READERS[provider] || !dirs[provider]) continue;
    const before = agg.size;
    const add = (model, ts, input, cached, output, id, cacheWrite = 0) => {
      if (!model || !ts || input + cached + output === 0) return;
      const date = new Date(ts);
      if (Number.isNaN(date.getTime())) return;
      const day = date.toISOString().slice(0, 10);
      const k = `${provider}|${model}|${day}`;
      const r = agg.get(k) ?? { provider, model, date: day, input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, cache_write_tokens: 0, requests: 0, max_context: 0, max_output: 0, _rows: [] };
      r.input_tokens += input; r.cached_input_tokens += cached; r.output_tokens += output;
      // A subset of input_tokens, kept out of the digest rows so days synced by older clients keep their digest.
      r.cache_write_tokens += Math.min(cacheWrite, input);
      r.requests += 1;
      r.max_context = Math.max(r.max_context, input + cached);
      r.max_output = Math.max(r.max_output, output);
      r._rows.push([sha(String(id ?? `${ts}:${r.requests}`)), input, cached, output]);
      agg.set(k, r);
    };
    let skipped;
    try { skipped = await READERS[provider](dirs[provider], add); } catch (e) {
      // One unreadable source (e.g. an opencode.db without the expected tables) must not block the others.
      // Drop its partial rows: an upload replaces whole days, so half-read days would under-count.
      for (const k of agg.keys()) if (k.startsWith(`${provider}|`)) agg.delete(k);
      skipped = String(e?.message ?? e).slice(0, 120);
    }
    found[provider] = skipped ?? agg.size - before;
  }
  const records = [...agg.values()].map(({ _rows, ...r }) => {
    _rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return { ...r, digest: 'v1:' + sha(_rows.map((x) => x.join(':')).join('\n')), ids: _rows.slice(0, ID_SAMPLE).map((x) => x[0].slice(0, 16)) };
  }).sort((a, b) => a.date.localeCompare(b.date) || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
  return { records, found };
}

// ---- Code: lines agents wrote (from the same logs) and lines the user committed (git, read-only) ----
// Only daily totals leave this module: no code, file names, repo names, paths or emails.

/** Added lines in an apply_patch body; Codex sometimes logs it inside an escaped JS/JSON string. */
export function patchAdds(src) {
  let n = 0;
  for (const m of src.matchAll(/\*\*\* Begin Patch([\s\S]*?)\*\*\* End Patch/g)) {
    const body = m[1].includes('\n') ? m[1] : m[1].replace(/\\n/g, '\n');
    n += body.split('\n').filter((l) => l.startsWith('+')).length;
  }
  return n;
}

// Each reader calls add(timestamp, addedLines, cwd) per file edit the agent made.
// ponytail: counts edits as logged, even ones later reverted or rejected; the git side is the reality check.
const CODE_READERS = {
  // Edit/Write tool results carry a structuredPatch (+/- lines) or, for new files, the whole content.
  async claude(dirs, add) {
    const seen = new Set();
    for (const dir of dirs) for (const f of jsonl(dir)) {
      await eachLine(f, ['"structuredPatch"'], (d) => {
        const r = d.toolUseResult;
        if (!r || typeof r !== 'object' || !d.uuid || seen.has(d.uuid)) return;
        seen.add(d.uuid);
        const lines = r.type === 'create' && typeof r.content === 'string' ? r.content.split('\n').length
          : (r.structuredPatch ?? []).reduce((a, h) => a + (h.lines ?? []).filter((l) => l.startsWith('+')).length, 0);
        add(d.timestamp, lines, d.cwd);
      });
    }
  },
  // apply_patch calls, either direct or wrapped in an exec tool call. The session's cwd comes from its meta/turn lines.
  async codex(dirs, add) {
    for (const dir of dirs) for (const f of jsonl(dir)) {
      let cwd = null;
      const seen = new Set();
      await eachLine(f, ['"cwd"', 'Begin Patch'], (d) => {
        const p = d.payload ?? {};
        if (typeof p.cwd === 'string') cwd = p.cwd;
        const src = typeof p.input === 'string' ? p.input : typeof p.arguments === 'string' ? p.arguments : '';
        if (!['custom_tool_call', 'function_call'].includes(p.type) || !src.includes('*** Begin Patch') || seen.has(p.call_id)) return;
        seen.add(p.call_id);
        add(d.timestamp, patchAdds(src), cwd);
      });
    }
  },
};

/** Lockfiles, build output and vendored code aren't anyone's writing. */
const NOT_CODE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|composer\.lock|Gemfile\.lock)$|(^|\/)(node_modules|dist|build|vendor|\.next|coverage)\/|\.(min\.js|min\.css|map|snap|lock)$/;
/** Commits adding more than this are imports or generated code, not a day's work. */
export const BIG_COMMIT = 5000;

const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000, maxBuffer: 256e6 }).trim();

/**
 * The user's own commits in the repos their agents worked in (never a disk scan), since `since`.
 * Read-only git commands; the author filter is each repo's configured user.email.
 * Returns [{ date, lines }] per commit, deduped by hash across worktrees and clones.
 */
export function gitCommits(cwds, since) {
  const repos = new Map();
  for (const cwd of cwds) {
    if (!cwd || !existsSync(cwd)) continue;
    try {
      const [top, common] = git(cwd, ['rev-parse', '--show-toplevel', '--git-common-dir']).split('\n');
      repos.set(resolve(cwd, common), top); // worktrees of one repo share a common dir
    } catch {} // not a repo
  }
  const seen = new Set(), out = [];
  for (const top of repos.values()) {
    let log;
    try {
      const email = git(top, ['config', 'user.email']);
      if (!email) continue;
      log = git(top, ['log', '--all', '--no-merges', '-F', `--author=<${email}>`, `--since=${since}T00:00:00Z`, '--format=%x01%H %at', '--numstat']);
    } catch { continue; }
    let cur = null;
    const flush = () => { if (cur && cur.lines > 0 && cur.lines <= BIG_COMMIT) out.push(cur); };
    for (const line of log.split('\n')) {
      if (line.startsWith('\x01')) {
        flush();
        const [hash, t] = line.slice(1).split(' ');
        cur = seen.has(hash) ? null : { date: new Date(Number(t) * 1000).toISOString().slice(0, 10), lines: 0 };
        seen.add(hash);
        continue;
      }
      const [added, , path] = line.split('\t');
      if (cur && path && added !== '-' && !NOT_CODE.test(path)) cur.lines += Number(added) || 0;
    }
    flush();
  }
  return out;
}

/**
 * One row per UTC day: { date, ai_lines, commit_lines, commits }. Only days since the oldest agent log
 * are sent, because agents' logs expire and a day without them would read as hand-written.
 */
export async function collectCode(dirs = DEFAULT_DIRS, only = Object.keys(CODE_READERS), commits = gitCommits) {
  const days = new Map(), cwds = new Set();
  const day = (date) => days.get(date) ?? days.set(date, { date, ai_lines: 0, commit_lines: 0, commits: 0 }).get(date);
  for (const p of only) {
    if (!CODE_READERS[p] || !dirs[p]) continue;
    try {
      await CODE_READERS[p](dirs[p], (ts, lines, cwd) => {
        const t = new Date(ts);
        if (Number.isNaN(t.getTime())) return;
        if (cwd) cwds.add(cwd);
        day(t.toISOString().slice(0, 10)).ai_lines += lines;
      });
    } catch {} // one unreadable source must not block the rest
  }
  const since = [...days.keys()].sort()[0];
  if (since) for (const c of commits(cwds, since)) if (c.date >= since) { const d = day(c.date); d.commit_lines += c.lines; d.commits += 1; }
  return [...days.values()].filter((d) => d.ai_lines || d.commits).sort((a, b) => a.date.localeCompare(b.date));
}
