// Trust signals for self-reported usage: plausibility rules on upload, and account verification
// against Claude, ChatGPT (Codex) and Cursor. Endpoint choices follow CodexBar (github.com/steipete/CodexBar).
import { createHash, createPublicKey, verify as verifySig } from 'node:crypto';

const env = (k: string, d: number) => (process.env[k] ? Number(process.env[k]) : d);
export const LIMITS = {
  /** A single provider+model+day record above this is impossible → rejected. */
  maxRecordTokens: env('MAX_RECORD_TOKENS', 10e9),
  /** A user's day above this is flagged for review (≈3.4× the heaviest real day seen while building this). */
  dailyFlagTokens: env('DAILY_FLAG_TOKENS', 3e9),
  /** Unverified accounts wait this long after their first pairing before they're ranked. */
  probationDays: env('PROBATION_DAYS', 7),
  /** Codex ID tokens older than this are refused (they expire after an hour but stay verifiable). */
  codexMaxAgeDays: env('CODEX_MAX_AGE_DAYS', 30),
  /** Largest real context window (with headroom); a single request above this is impossible. */
  maxContext: env('MAX_CONTEXT_TOKENS', 2e6),
  /** Largest real single-response output (with headroom). */
  maxOutput: env('MAX_OUTPUT_TOKENS', 2e5),
  /** Requests per user per day above this are flagged (≈18× the busiest real day seen while building this). */
  dailyRequestFlag: env('DAILY_REQUEST_FLAG', 20000),
  /** A record first uploaded within this many hours after its day ended counts as live-tracked. */
  liveWindowHours: env('LIVE_WINDOW_HOURS', 36),
  /** Active devices allowed per user. */
  maxDevices: env('MAX_DEVICES', 5),
  /** Claude tokens-per-percent outlier check: minimum peers on the same plan, and the factor over their median. */
  ratioMinPeers: env('RATIO_MIN_PEERS', 10),
  ratioOutlierFactor: env('RATIO_OUTLIER_FACTOR', 3),
};

export type FlagRule = 'daily-cap' | 'history-rewrite' | 'request-rate' | 'shared-logs' | 'modified-client' | 'usage-ratio';
export type Flag = { rule: FlagRule; date: string; detail: string; at: string };
/** Request-level evidence the CLI (0.5+) sends with each daily record. */
export type Evidence = { requests: number; maxContext: number; maxOutput: number; digest: string };
export type Incoming = { key: string; date: string; total: number; evidence?: Evidence };
export type Prior = { total: number; digest?: string };

const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const human = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(0) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(0) + 'K' : String(n));

/** Parses the optional evidence fields of an uploaded record; undefined if absent or malformed. */
export function readEvidence(r: any): Evidence | undefined {
  const ok = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
  if (!ok(r?.requests) || !ok(r?.max_context) || !ok(r?.max_output) || typeof r?.digest !== 'string' || !/^v\d+:[0-9a-f]{64}$/.test(r.digest)) return undefined;
  return { requests: r.requests, maxContext: r.max_context, maxOutput: r.max_output, digest: r.digest };
}

/**
 * Checks one upload. `existing` maps record key → what's stored for it; `otherDaily` maps date →
 * the user's totals that day from records not in this upload.
 */
export function checkUpload(incoming: Incoming[], existing: Map<string, Prior>, otherDaily: Map<string, { tokens: number; requests: number }>, today: string) {
  const rejected: { index: number; reason: string }[] = [];
  const flags: Omit<Flag, 'at'>[] = [];
  const daily = new Map([...otherDaily].map(([d, v]) => [d, { ...v }]));
  const tomorrow = addDays(today, 1), rewriteBefore = addDays(today, -3);

  incoming.forEach((r, index) => {
    if (r.date > tomorrow) return rejected.push({ index, reason: `date ${r.date} is in the future` });
    if (r.date < '2023-01-01') return rejected.push({ index, reason: `date ${r.date} predates coding agents` });
    if (r.total > LIMITS.maxRecordTokens) return rejected.push({ index, reason: `${human(r.total)} tokens in one model-day is not plausible` });
    const e = r.evidence;
    if (e) {
      // Physics: no single request can exceed the largest real context window or output limit, and the
      // day's total can't exceed what its requests could carry.
      if (e.requests < 1) return rejected.push({ index, reason: `${r.date}: tokens reported with zero requests` });
      if (e.maxContext > LIMITS.maxContext) return rejected.push({ index, reason: `${r.date}: a ${human(e.maxContext)}-token request exceeds any model's context window` });
      if (e.maxOutput > LIMITS.maxOutput) return rejected.push({ index, reason: `${r.date}: a ${human(e.maxOutput)}-token response exceeds any model's output limit` });
      if (r.total > e.requests * (e.maxContext + e.maxOutput)) return rejected.push({ index, reason: `${r.date}: ${human(r.total)} tokens can't fit in ${e.requests} requests of at most ${human(e.maxContext + e.maxOutput)}` });
    }
    const day = daily.get(r.date) ?? { tokens: 0, requests: 0 };
    day.tokens += r.total; day.requests += e?.requests ?? 0;
    daily.set(r.date, day);

    // Old days can still grow a little (late-written logs, a resumed session, a collector update), so only
    // a big jump on a day older than 3 days counts as rewritten history. Digest changes alone flagged honest users.
    const old = existing.get(r.key);
    if (old && r.date < rewriteBefore && r.total > old.total * 1.25 && r.total - old.total > 10e6) {
      flags.push({ rule: 'history-rewrite', date: r.date, detail: `${r.date} changed after it was synced (${human(old.total)} → ${human(r.total)} tokens)` });
    }
  });
  for (const [date, { tokens, requests }] of daily) {
    if (tokens > LIMITS.dailyFlagTokens) flags.push({ rule: 'daily-cap', date, detail: `${human(tokens)} tokens on ${date} is above the ${human(LIMITS.dailyFlagTokens)} review threshold` });
    if (requests > LIMITS.dailyRequestFlag) flags.push({ rule: 'request-rate', date, detail: `${requests.toLocaleString('en-US')} requests on ${date} is above the ${LIMITS.dailyRequestFlag.toLocaleString('en-US')} review threshold` });
  }
  return { rejected, flags };
}

/**
 * Claude cross-check from `verify claude`: reported tokens per 1% of the weekly limit, compared with
 * other verified users on the same plan. Returns a flag detail when the ratio is an outlier.
 */
export function usageRatioOutlier(ratio: number, peers: number[]): string | null {
  if (peers.length < LIMITS.ratioMinPeers || !(ratio > 0)) return null;
  const sorted = [...peers].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  return ratio > median * LIMITS.ratioOutlierFactor
    ? `reported ${human(ratio)} tokens per 1% of the weekly Claude limit, over ${LIMITS.ratioOutlierFactor}× the median of ${peers.length} verified users on the same plan (${human(median)})`
    : null;
}

// ---- account verification ----

export type Verification = {
  account: string; plan: string | null; emailMatches: boolean | null; verifiedAt: string; note?: string;
  /** Claude only: weekly-limit % used at verification, the user's reported Claude tokens over the prior 7 days, and their ratio. */
  weeklyPct?: number; claudeTokens7d?: number; tokensPerPct?: number;
};
export type Fetch = typeof fetch;
export type CursorEvent = { model: string; date: string; input: number; cached: number; output: number };

export class VerifyError extends Error {}
const hashId = (provider: string, id: string) => createHash('sha256').update(`${provider}:${id}`).digest('hex').slice(0, 32);
const b64json = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

async function getJson(fetchFn: Fetch, url: string, init: RequestInit, what: string) {
  const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(15000) });
  if (res.status === 401 || res.status === 403) throw new VerifyError(`${what} rejected the login — sign in again and retry`);
  if (!res.ok) throw new VerifyError(`${what} returned HTTP ${res.status}`);
  return res.json() as Promise<any>;
}

// Codex: ~/.codex/auth.json holds an OpenAI-signed ID token (RS256). Checking the signature against
// OpenAI's public keys proves the ChatGPT account and plan without any credential that can act as the user.
const OPENAI_ISS = 'https://auth.openai.com';
const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
let jwks: { at: number; keys: any[] } | null = null;

export async function verifyCodex(idToken: string, userEmail: string, fetchFn: Fetch = fetch, nowMs = Date.now()): Promise<Verification> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new VerifyError('Not a Codex ID token');
  const header = b64json(parts[0]), claims = b64json(parts[1]);
  if (header.alg !== 'RS256') throw new VerifyError('Unexpected token algorithm');
  if (!jwks || nowMs - jwks.at > 3600e3) {
    jwks = { at: nowMs, keys: (await getJson(fetchFn, `${OPENAI_ISS}/.well-known/jwks.json`, {}, 'OpenAI')).keys };
  }
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new VerifyError('Token was signed with a key OpenAI no longer publishes — run `codex` once to refresh your login, then retry');
  const ok = verifySig('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new VerifyError('Signature check failed — this token was not issued by OpenAI');
  const aud = [claims.aud].flat();
  if (claims.iss !== OPENAI_ISS || !aud.includes(CODEX_CLIENT_ID)) throw new VerifyError('Token was not issued to the Codex CLI');
  const ageDays = (nowMs / 1000 - claims.iat) / 86400;
  if (!(ageDays <= LIMITS.codexMaxAgeDays)) throw new VerifyError(`Token is ${Math.floor(ageDays)} days old — run \`codex\` once to refresh your login, then retry`);
  const auth = claims['https://api.openai.com/auth'] ?? {};
  const id = auth.chatgpt_user_id ?? auth.user_id ?? claims.sub;
  if (!id) throw new VerifyError('Token has no account id');
  return {
    account: hashId('openai', id), plan: auth.chatgpt_plan_type ?? null,
    emailMatches: claims.email_verified && claims.email ? claims.email.toLowerCase() === userEmail : null,
    verifiedAt: new Date(nowMs).toISOString(),
  };
}

// Claude: its OAuth token is opaque, so the server asks Anthropic once and then drops the token.
// Needs the `user:profile` scope that Claude Code's own sign-in grants.
export async function verifyClaude(accessToken: string, userEmail: string, fetchFn: Fetch = fetch, nowMs = Date.now()): Promise<Verification> {
  const init = { headers: { authorization: `Bearer ${accessToken}`, 'anthropic-beta': 'oauth-2025-04-20' } };
  const profile = await getJson(fetchFn, 'https://api.anthropic.com/api/oauth/profile', init, 'Anthropic');
  const id = profile.account?.uuid;
  if (!id) throw new VerifyError('Anthropic returned no account id');
  const org = profile.organization ?? {};
  // Weekly quota use is a coarse cross-check on reported tokens; best-effort only.
  const usage = await getJson(fetchFn, 'https://api.anthropic.com/api/oauth/usage', init, 'Anthropic').catch(() => null);
  const weekly = usage?.seven_day?.utilization;
  const email = profile.account?.email_address ?? profile.account?.email;
  return {
    account: hashId('anthropic', id), plan: org.rate_limit_tier ?? org.organization_type ?? null,
    emailMatches: email ? email.toLowerCase() === userEmail : null,
    verifiedAt: new Date(nowMs).toISOString(),
    note: typeof weekly === 'number' ? `weekly limit ${Math.round(weekly)}% used when verified` : undefined,
    weeklyPct: typeof weekly === 'number' ? weekly : undefined,
  };
}

// Cursor: keeps no token logs locally, but its dashboard API returns per-request token counts.
// The server fetches them itself, so Cursor numbers are provider-verified, not self-reported.
export async function verifyCursor(accessToken: string, userEmail: string, fetchFn: Fetch = fetch, nowMs = Date.now()) {
  let sub: string;
  try { sub = b64json(accessToken.split('.')[1]).sub; } catch { throw new VerifyError('Not a Cursor access token'); }
  const cookie = `WorkosCursorSessionToken=${String(sub).split('|').pop()}%3A%3A${accessToken}`;
  const me = await getJson(fetchFn, 'https://cursor.com/api/auth/me', { headers: { cookie } }, 'Cursor');
  const id = me.sub ?? me.id ?? sub;

  const events: CursorEvent[] = [];
  // ponytail: page cap of 200 × 500 events; raise it if heavy users hit the ceiling.
  for (let page = 1, seen = 0; page <= 200; page++) {
    const body = await getJson(fetchFn, 'https://cursor.com/api/dashboard/get-filtered-usage-events', {
      method: 'POST',
      headers: { cookie, origin: 'https://cursor.com', 'content-type': 'application/json' },
      body: JSON.stringify({ page, pageSize: 500, startDate: '0', endDate: String(nowMs) }),
    }, 'Cursor');
    const rows: any[] = body.usageEventsDisplay ?? [];
    for (const e of rows) {
      const t = e.tokenUsage;
      if (!t) continue;
      const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);
      events.push({
        model: String(e.model ?? 'unknown').slice(0, 100), date: new Date(Number(e.timestamp)).toISOString().slice(0, 10),
        input: n(t.inputTokens) + n(t.cacheWriteTokens), cached: n(t.cacheReadTokens), output: n(t.outputTokens),
      });
    }
    seen += rows.length;
    if (!rows.length || seen >= Number(body.totalUsageEventsCount ?? Infinity)) break;
  }
  const verification: Verification = {
    account: hashId('cursor', id), plan: me.membershipType ?? null,
    emailMatches: me.email ? me.email.toLowerCase() === userEmail : null,
    verifiedAt: new Date(nowMs).toISOString(), note: `${events.length} usage events imported from Cursor`,
  };
  return { verification, events };
}
