#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { collect, collectCode, SOURCES } from './collect.js';
import * as autosync from './autosync.js';

// node:sqlite (OpenCode reader) prints an ExperimentalWarning on some Node versions; it's noise for users.
const emitWarning = process.emitWarning;
process.emitWarning = (w, ...rest) => (String(w).includes('SQLite') ? undefined : emitWarning.call(process, w, ...rest));

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
// Fingerprint of this client's own files, compared server-side with the same version on npm. A tripwire
// for casual edits only (see lib/client-integrity.ts); must match clientHash() there.
const CLIENT_HASH = (() => {
  const h = createHash('sha256');
  for (const f of ['autosync.js', 'bin.js', 'collect.js']) h.update(f).update('\0').update(readFileSync(new URL(`./${f}`, import.meta.url))).update('\0');
  return h.digest('hex');
})();
const DIR = process.env.AGENT_USAGE_HOME ?? join(homedir(), '.agent-usage');
const CONFIG = join(DIR, 'config.json');
const STATE = join(DIR, 'state.json');
// The hosted Agent Usage service. Users never need to change this; --server / AGENT_USAGE_SERVER are for testing.
const DEFAULT_SERVER = 'https://agentusage.app';
const PKG = 'agentusage-cli';

const [cmd = 'help', ...rest] = process.argv.slice(2);
const flag = (name) => { const i = rest.indexOf('--' + name); return i >= 0 ? rest[i + 1] : undefined; };
const positional = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));

const readConfig = () => { try { return JSON.parse(readFileSync(CONFIG, 'utf8')); } catch { return null; } };
const need = () => {
  const c = readConfig();
  if (!c) { console.error(`Not signed in. Run: npx ${PKG} login`); process.exit(1); }
  return c;
};

async function api(server, path, body, token) {
  const res = await fetch(server.replace(/\/$/, '') + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-agentusage-client': `${VERSION}+${CLIENT_HASH}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

const onlyFlag = () => flag('only')?.split(',').map((x) => x.trim()).filter(Boolean);
async function gather(c) {
  const only = onlyFlag() ?? c?.only;
  const bad = only?.filter((x) => !SOURCES[x]);
  if (bad?.length) throw new Error(`Unknown source ${bad.join(', ')}. Known: ${Object.keys(SOURCES).join(', ')}`);
  return collect(undefined, only);
}
// Line counts: agent edits from the same logs, plus the user's own commits in the repos those agents worked in.
// Off with --no-code at login (remembered) or on any command.
const codeOff = (c) => rest.includes('--no-code') || c?.code === false;
const gatherCode = (c) => (codeOff(c) ? [] : collectCode(undefined, onlyFlag() ?? c?.only));
const codeSummary = (code) => {
  const s = code.reduce((a, d) => ({ ai: a.ai + d.ai_lines, lines: a.lines + d.commit_lines, commits: a.commits + d.commits }), { ai: 0, lines: 0, commits: 0 });
  return `  ${'Code'.padEnd(12)} ${code.length ? `${code.length} days · ${s.ai} lines by agents · ${s.lines} lines in ${s.commits} commits` : 'none counted'}`;
};
const summary = (found) => Object.entries(found)
  .map(([k, v]) => `  ${SOURCES[k].padEnd(12)} ${typeof v === 'string' ? `skipped (${v})` : v ? `${v} daily records` : 'no logs found'}`).join('\n');

const withIds = (records, deviceId) => records.map((r) => ({
  ...r,
  // Stable per device+provider+model+day, so re-syncing a day replaces it instead of double counting.
  event_id: createHash('sha256').update(`${deviceId}|${r.provider}|${r.model}|${r.date}`).digest('hex').slice(0, 32),
  collector_version: VERSION,
}));

const writeState = (s) => { try { writeFileSync(STATE, JSON.stringify(s, null, 2)); } catch {} };
const readState = () => { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return {}; } };

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch {}
}

async function sync(c, quiet = false) {
  const [{ records: raw, found }, code] = await Promise.all([gather(c), gatherCode(c)]);
  const records = withIds(raw, c.deviceId);
  let r;
  try { r = await api(c.server, '/api/ingest', { records, code }, c.token); }
  catch (e) { writeState({ ...readState(), lastRun: new Date().toISOString(), lastError: e.message }); throw e; }
  writeState({ lastRun: new Date().toISOString(), lastOk: new Date().toISOString(), records: r.accepted });
  if (quiet) { if (r.flags?.length) console.log(new Date().toISOString(), 'flagged:', r.flags.join('; ')); }
  else {
    console.log(`Synced ${r.accepted} daily records to ${c.server}\n${summary(found)}\n${codeSummary(code)}`);
    if (r.rejected?.length) console.log(`Not counted (${r.rejected.length}):\n  ${r.rejected.slice(0, 5).join('\n  ')}`);
    if (r.flags?.length) console.log(`Flagged for review (you won't be ranked until it's cleared):\n  ${r.flags.join('\n  ')}`);
  }
  return r;
}

// ---- verify: read each tool's own login, locally, only when the user runs `agentusage verify` ----
const readJsonFile = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

const CREDENTIALS = {
  codex: {
    // Only the OpenAI-signed ID token leaves the machine; the access and refresh tokens are never read.
    sends: 'your Codex ID token (signed by OpenAI; it proves your account but cannot be used to act as you)',
    sensitive: false,
    read() {
      const auth = readJsonFile(join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'auth.json'));
      if (!auth?.tokens?.id_token) throw new Error('Not signed in to Codex with ChatGPT — run `codex login` first');
      return auth.tokens.id_token;
    },
  },
  claude: {
    sends: 'your Claude Code login token, used once to ask Anthropic who you are, then discarded',
    sensitive: true,
    read() {
      const dir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
      let creds = readJsonFile(join(dir, '.credentials.json'));
      if (!creds && process.platform === 'darwin') {
        try { creds = JSON.parse(execFileSync('security', ['find-generic-password', '-s', 'Claude Code-credentials', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch {}
      }
      const o = creds?.claudeAiOauth;
      if (!o?.accessToken) throw new Error('No Claude Code sign-in found — run `claude` and log in with your Claude account first');
      if (o.expiresAt && o.expiresAt < Date.now() + 60e3) throw new Error('Your Claude Code login has expired — run `claude` once so it refreshes, then retry');
      if (Array.isArray(o.scopes) && !o.scopes.includes('user:profile')) throw new Error('This Claude login lacks the user:profile scope (setup-token logins can\'t verify) — log in with `claude` instead');
      return o.accessToken;
    },
  },
  cursor: {
    sends: 'your Cursor login token, used once to read your account and token usage from Cursor, then discarded',
    sensitive: true,
    async read() {
      const file = process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Application Support', 'Cursor', 'User', 'globalStorage', 'state.vscdb')
        : join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'Cursor', 'User', 'globalStorage', 'state.vscdb');
      if (!existsSync(file)) throw new Error('Cursor is not installed or not signed in');
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        const v = db.prepare("SELECT value FROM ItemTable WHERE key = 'cursorAuth/accessToken'").get()?.value;
        const token = typeof v === 'string' ? v : v ? Buffer.from(v).toString(Buffer.from(v).includes(0) ? 'utf16le' : 'utf8') : '';
        if (!token.trim()) throw new Error('Not signed in to Cursor — open Cursor and sign in first');
        return token.replace(/^\uFEFF/, '').trim();
      } finally { db.close(); }
    },
  },
};

async function confirm(question, def = false) {
  if (rest.includes('--yes')) return true;
  if (!process.stdin.isTTY) throw new Error('Needs confirmation — re-run in a terminal or add --yes');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(`${question} ${def ? '[Y/n]' : '[y/N]'} `)).trim().toLowerCase();
  rl.close();
  return a ? a === 'y' || a === 'yes' : def;
}

const total = (r) => r.input_tokens + r.cached_input_tokens + r.output_tokens;
const fmt = (n) => Math.round(n).toLocaleString('en-US');

const commands = {
  // Device authorization: the browser approves, this process polls for its credential.
  async login() {
    const server = (flag('server') ?? process.env.AGENT_USAGE_SERVER ?? DEFAULT_SERVER).replace(/\/$/, '');
    const name = flag('name') ?? hostname().replace(/\.local$/, '');
    const start = await api(server, '/api/cli/start', { deviceName: name, version: VERSION });
    console.log(`\nTo connect "${name}", open:\n\n  ${start.verifyUrl}\n\nand check the page shows this code:  ${start.userCode}\n`);
    if (!rest.includes('--no-browser')) openBrowser(start.verifyUrl);
    process.stdout.write('Waiting for approval…');
    const deadline = Date.now() + start.expiresIn * 1000;
    let r;
    for (;;) {
      if (Date.now() > deadline) throw new Error('\nThe sign-in link expired. Run login again.');
      await new Promise((ok) => setTimeout(ok, start.interval * 1000));
      const res = await fetch(`${server}/api/cli/poll`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceCode: start.deviceCode }) });
      const body = await res.json().catch(() => ({}));
      if (res.status === 202) continue;
      if (body.status === 'approved') { r = body; break; }
      throw new Error(body.status === 'denied' ? '\nThe request was denied in the browser.' : '\nThe sign-in link expired. Run login again.');
    }
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    writeFileSync(CONFIG, JSON.stringify({ server, deviceId: r.deviceId, token: r.token, only: onlyFlag(), ...(rest.includes('--no-code') ? { code: false } : {}) }, null, 2), { mode: 0o600 });
    console.log(` approved.\nSigned in to ${r.displayName}'s profile. Uploading your history…`);
    await sync(readConfig());

    if (rest.includes('--no-autosync') || autosync.isEnabled()) return;
    const yes = rest.includes('--autosync') || (process.stdin.isTTY && await confirm('Keep syncing automatically in the background every 30 minutes?', true));
    if (yes) console.log(`Auto-sync on: ${autosync.enable(DIR)}. Turn it off with: npx ${PKG} autosync off`);
    else console.log(`Auto-sync is off. Turn it on later with: npx ${PKG} autosync on`);
  },

  async autosync() {
    const action = positional[0] ?? 'status';
    if (action === 'on') {
      need();
      console.log(`Auto-sync on: ${autosync.enable(DIR, Number(flag('every') ?? 30))}. Log: ${join(DIR, 'autosync.log')}`);
    } else if (action === 'off') {
      autosync.disable(DIR);
      console.log('Auto-sync off.');
    } else {
      const st = readState();
      console.log(`auto-sync  ${autosync.isEnabled() ? 'on' : 'off'}`);
      console.log(`last run   ${st.lastRun ?? 'never'}${st.lastError ? ` · failed: ${st.lastError}` : ''}`);
      console.log(`last ok    ${st.lastOk ?? 'never'}`);
    }
  },

  async sync() { await sync(need(), rest.includes('--quiet')); },

  async watch() {
    const c = need();
    const mins = Number(flag('every') ?? 5);
    console.log(`Syncing every ${mins} min. Ctrl+C to stop.`);
    for (;;) {
      try { await sync(c); } catch (e) { console.error(new Date().toISOString(), 'sync failed:', e.message); }
      await new Promise((r) => setTimeout(r, mins * 6e4));
    }
  },

  async preview() {
    const c = readConfig();
    const [{ records: raw, found }, code] = await Promise.all([gather(c), gatherCode(c)]);
    const records = withIds(raw, c?.deviceId ?? 'unpaired');
    console.log(JSON.stringify({ records: records.slice(-5), code: code.slice(-5) }, null, 2));
    console.log(`\n${records.length} daily records and ${code.length} days of line counts would be uploaded (last 5 of each shown). Nothing else is sent.\n${summary(found)}\n${codeSummary(code)}`);
  },

  async status() {
    const period = flag('period') ?? new Date().toISOString().slice(0, 7);
    const rows = (await gather(readConfig())).records.filter((r) => period === 'all' || r.date.startsWith(period));
    const byModel = {}, bySource = {};
    for (const r of rows) {
      byModel[r.model] = (byModel[r.model] ?? 0) + total(r);
      bySource[r.provider] = (bySource[r.provider] ?? 0) + total(r);
    }
    const sum = Object.values(byModel).reduce((a, b) => a + b, 0);
    const c = readConfig();
    console.log(`period     ${period}`);
    console.log(`reported   ${fmt(sum)} tokens`);
    console.log(`active     ${new Set(rows.map((r) => r.date)).size} days`);
    const list = (label, obj, name = (k) => k) => Object.entries(obj).sort((a, b) => b[1] - a[1]).forEach(([k, v], i) =>
      console.log(`${i ? '          ' : label} ${name(k).padEnd(24)} ${fmt(v).padStart(16)}`));
    list('sources   ', bySource, (k) => SOURCES[k]);
    list('models    ', byModel);
    console.log(`signed in  ${c ? `yes · ${c.server}` : 'no'}`);
    console.log(`auto-sync  ${autosync.isEnabled() ? 'on' : 'off'}${readState().lastOk ? ` · last sync ${readState().lastOk}` : ''}`);
  },

  async verify() {
    const c = need();
    const which = positional[0] ? [positional[0]] : Object.keys(CREDENTIALS);
    if (which.some((w) => !CREDENTIALS[w])) throw new Error(`Unknown account "${positional[0]}". Use claude, codex or cursor.`);
    for (const provider of which) {
      const cred = CREDENTIALS[provider];
      let token;
      try { token = await cred.read(); } catch (e) {
        console.log(`${provider.padEnd(7)} skipped · ${e.message}`);
        continue;
      }
      if (cred.sensitive && !(await confirm(`${provider}: this sends ${cred.sends}, to ${c.server}. Continue?`))) {
        console.log(`${provider.padEnd(7)} skipped · not confirmed`);
        continue;
      }
      try {
        const r = await api(c.server, `/api/verify/${provider}`, { token }, c.token);
        const extra = [r.plan && `plan ${r.plan}`, r.emailMatches === false && 'email differs from your profile', r.note].filter(Boolean).join(' · ');
        console.log(`${provider.padEnd(7)} verified ✓ ${extra}`);
      } catch (e) {
        console.log(`${provider.padEnd(7)} failed · ${e.message}`);
      }
    }
  },

  async logout() {
    const c = readConfig();
    if (c) await api(c.server, '/api/unpair', {}, c.token).catch(() => {});
    autosync.disable(DIR);
    rmSync(CONFIG, { force: true });
    rmSync(join(DIR, 'app'), { recursive: true, force: true });
    console.log('Signed out. Auto-sync stopped and the local credential removed.');
  },

  async help() {
    console.log(`agentusage ${VERSION} — reports AI coding-agent token counts, never content.

Run with \`npx ${PKG} <command>\`, or install once (\`npm i -g ${PKG}\`) and use \`agentusage <command>\`.

  login [--name DEVICE] [--only a,b] [--no-code]
                                        sign in through the browser, upload your history, offer auto-sync
  sync                                  upload daily token counts now
  autosync on|off|status [--every MIN]  background sync with your OS scheduler (default every 30 min)
  watch [--every MINUTES]               keep syncing in this terminal instead
  preview                               print exactly what would be uploaded
  status [--period YYYY-MM|all]         local totals, no network
  verify [claude|codex|cursor] [--yes]  prove you own these accounts
                                        (Cursor also imports Cursor's own token counts)
  logout                                stop auto-sync, revoke and forget this device

Sources (limit sync/preview/status with --only ${Object.keys(SOURCES).join(',')}):
${Object.values(SOURCES).join(', ')}.

Reads each tool's local session logs. Sends source, model, UTC date and input / cached /
output token counts per day. No prompts, code, paths or credentials.
Also sends daily line counts: lines your agents wrote (from the same logs) and lines you
committed (read-only \`git log\` in the repos those agents worked in, filtered to your
git email). No code, file or repo names leave. Skip them with --no-code.
Config: ${CONFIG}`);
  },
};

commands.unpair = commands.logout;
(commands[cmd] ?? commands.help)().catch((e) => { console.error('Error:', e.message); process.exit(1); });
