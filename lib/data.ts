// Shared by the web app and the API server (server/index.ts imports this file directly).

/**
 * Coding tools with usage on the leaderboard. All but Cursor come from local logs (cli/collect.js);
 * Cursor has no local token logs, so its numbers come only from Cursor's API via `agentusage verify cursor`.
 */
export const PROVIDER_NAME = {
  claude: 'Claude Code', codex: 'Codex', pi: 'Pi', opencode: 'OpenCode', muse: 'Muse Code', gemini: 'Gemini CLI', cursor: 'Cursor',
} as const;
/** Accounts a user can prove they own (server/trust.ts). */
export const VERIFIERS = { claude: 'Claude', codex: 'ChatGPT', cursor: 'Cursor' } as const;
export type Verifier = keyof typeof VERIFIERS;
export type Provider = keyof typeof PROVIDER_NAME;
export const PROVIDERS = Object.keys(PROVIDER_NAME) as Provider[];
export type Period = 'month' | 'week' | 'day' | 'all';
export type Filters = { period: Period; country: string; provider: '' | Provider; model: string; verified?: boolean; metric?: 'tokens' | 'water' | 'code' };

/** The water board ranks by efficiency, so tiny or one-off usage can't top it: entrants need this many tokens in the period. */
export const WATER_MIN: Record<Period, number> = { day: 5e6, week: 25e6, month: 100e6, all: 100e6 };

/** ISO 3166-1 alpha-2 → English name (generated from Intl.DisplayNames). Self-reported, used for the country board. */
export const COUNTRY: Record<string, string> = {
  AD: 'Andorra', AE: 'United Arab Emirates', AF: 'Afghanistan', AG: 'Antigua & Barbuda', AI: 'Anguilla',
  AL: 'Albania', AM: 'Armenia', AO: 'Angola', AQ: 'Antarctica', AR: 'Argentina', AS: 'American Samoa', AT: 'Austria',
  AU: 'Australia', AW: 'Aruba', AX: 'Åland Islands', AZ: 'Azerbaijan', BA: 'Bosnia & Herzegovina', BB: 'Barbados',
  BD: 'Bangladesh', BE: 'Belgium', BF: 'Burkina Faso', BG: 'Bulgaria', BH: 'Bahrain', BI: 'Burundi', BJ: 'Benin',
  BL: 'St. Barthélemy', BM: 'Bermuda', BN: 'Brunei', BO: 'Bolivia', BQ: 'Caribbean Netherlands', BR: 'Brazil',
  BS: 'Bahamas', BT: 'Bhutan', BV: 'Bouvet Island', BW: 'Botswana', BY: 'Belarus', BZ: 'Belize', CA: 'Canada',
  CC: 'Cocos (Keeling) Islands', CD: 'Congo - Kinshasa', CF: 'Central African Republic', CG: 'Congo - Brazzaville',
  CH: 'Switzerland', CI: 'Côte d’Ivoire', CK: 'Cook Islands', CL: 'Chile', CM: 'Cameroon', CN: 'China',
  CO: 'Colombia', CR: 'Costa Rica', CU: 'Cuba', CV: 'Cape Verde', CW: 'Curaçao', CX: 'Christmas Island', CY: 'Cyprus',
  CZ: 'Czechia', DE: 'Germany', DJ: 'Djibouti', DK: 'Denmark', DM: 'Dominica', DO: 'Dominican Republic', DY: 'Benin',
  DZ: 'Algeria', EC: 'Ecuador', EE: 'Estonia', EG: 'Egypt', EH: 'Western Sahara', ER: 'Eritrea', ES: 'Spain',
  ET: 'Ethiopia', FI: 'Finland', FJ: 'Fiji', FK: 'Falkland Islands', FM: 'Micronesia', FO: 'Faroe Islands',
  FR: 'France', GA: 'Gabon', GB: 'United Kingdom', GD: 'Grenada', GE: 'Georgia', GF: 'French Guiana', GG: 'Guernsey',
  GH: 'Ghana', GI: 'Gibraltar', GL: 'Greenland', GM: 'Gambia', GN: 'Guinea', GP: 'Guadeloupe',
  GQ: 'Equatorial Guinea', GR: 'Greece', GS: 'South Georgia & South Sandwich Islands', GT: 'Guatemala', GU: 'Guam',
  GW: 'Guinea-Bissau', GY: 'Guyana', HK: 'Hong Kong SAR China', HM: 'Heard & McDonald Islands', HN: 'Honduras',
  HR: 'Croatia', HT: 'Haiti', HU: 'Hungary', HV: 'Burkina Faso', ID: 'Indonesia', IE: 'Ireland', IL: 'Israel',
  IM: 'Isle of Man', IN: 'India', IO: 'British Indian Ocean Territory', IQ: 'Iraq', IR: 'Iran', IS: 'Iceland',
  IT: 'Italy', JE: 'Jersey', JM: 'Jamaica', JO: 'Jordan', JP: 'Japan', KE: 'Kenya', KG: 'Kyrgyzstan', KH: 'Cambodia',
  KI: 'Kiribati', KM: 'Comoros', KN: 'St. Kitts & Nevis', KP: 'North Korea', KR: 'South Korea', KW: 'Kuwait',
  KY: 'Cayman Islands', KZ: 'Kazakhstan', LA: 'Laos', LB: 'Lebanon', LC: 'St. Lucia', LI: 'Liechtenstein',
  LK: 'Sri Lanka', LR: 'Liberia', LS: 'Lesotho', LT: 'Lithuania', LU: 'Luxembourg', LV: 'Latvia', LY: 'Libya',
  MA: 'Morocco', MC: 'Monaco', MD: 'Moldova', ME: 'Montenegro', MF: 'St. Martin', MG: 'Madagascar',
  MH: 'Marshall Islands', MK: 'North Macedonia', ML: 'Mali', MM: 'Myanmar (Burma)', MN: 'Mongolia',
  MO: 'Macao SAR China', MP: 'Northern Mariana Islands', MQ: 'Martinique', MR: 'Mauritania', MS: 'Montserrat',
  MT: 'Malta', MU: 'Mauritius', MV: 'Maldives', MW: 'Malawi', MX: 'Mexico', MY: 'Malaysia', MZ: 'Mozambique',
  NA: 'Namibia', NC: 'New Caledonia', NE: 'Niger', NF: 'Norfolk Island', NG: 'Nigeria', NH: 'Vanuatu',
  NI: 'Nicaragua', NL: 'Netherlands', NO: 'Norway', NP: 'Nepal', NR: 'Nauru', NU: 'Niue', NZ: 'New Zealand',
  OM: 'Oman', PA: 'Panama', PE: 'Peru', PF: 'French Polynesia', PG: 'Papua New Guinea', PH: 'Philippines',
  PK: 'Pakistan', PL: 'Poland', PM: 'St. Pierre & Miquelon', PN: 'Pitcairn Islands', PR: 'Puerto Rico',
  PS: 'Palestinian Territories', PT: 'Portugal', PW: 'Palau', PY: 'Paraguay', QA: 'Qatar', RE: 'Réunion',
  RH: 'Zimbabwe', RO: 'Romania', RS: 'Serbia', RU: 'Russia', RW: 'Rwanda', SA: 'Saudi Arabia', SB: 'Solomon Islands',
  SC: 'Seychelles', SD: 'Sudan', SE: 'Sweden', SG: 'Singapore', SH: 'St. Helena', SI: 'Slovenia',
  SJ: 'Svalbard & Jan Mayen', SK: 'Slovakia', SL: 'Sierra Leone', SM: 'San Marino', SN: 'Senegal', SO: 'Somalia',
  SR: 'Suriname', SS: 'South Sudan', ST: 'São Tomé & Príncipe', SV: 'El Salvador', SX: 'Sint Maarten', SY: 'Syria',
  SZ: 'Eswatini', TC: 'Turks & Caicos Islands', TD: 'Chad', TF: 'French Southern Territories', TG: 'Togo',
  TH: 'Thailand', TJ: 'Tajikistan', TK: 'Tokelau', TL: 'Timor-Leste', TM: 'Turkmenistan', TN: 'Tunisia', TO: 'Tonga',
  TR: 'Türkiye', TT: 'Trinidad & Tobago', TV: 'Tuvalu', TW: 'Taiwan', TZ: 'Tanzania', UA: 'Ukraine', UG: 'Uganda',
  UM: 'U.S. Outlying Islands', US: 'United States', UY: 'Uruguay', UZ: 'Uzbekistan', VA: 'Vatican City',
  VC: 'St. Vincent & Grenadines', VD: 'Vietnam', VE: 'Venezuela', VG: 'British Virgin Islands',
  VI: 'U.S. Virgin Islands', VN: 'Vietnam', VU: 'Vanuatu', WF: 'Wallis & Futuna', WS: 'Samoa', XK: 'Kosovo',
  YE: 'Yemen', YT: 'Mayotte', ZA: 'South Africa', ZM: 'Zambia', ZW: 'Zimbabwe',
};

/** Raw model id → family for the model filter, e.g. "claude-opus-5-5" → "claude-opus", "qwen/qwen3.5-9b" → "qwen". */
export function modelFamily(model: string): string {
  const s = model.toLowerCase().split('/').pop()!.replace(/:.*$/, '');
  if (s.startsWith('claude')) return ['opus', 'sonnet', 'haiku', 'fable'].map((f) => `claude-${f}`).find((f) => s.includes(f.slice(7))) ?? 'claude';
  if (s.startsWith('gpt')) return s.includes('nano') ? 'gpt-nano' : s.includes('mini') ? 'gpt-mini' : 'gpt';
  if (/^o\d/.test(s)) return 'openai-o';
  if (s.startsWith('gemini')) return s.includes('flash') ? 'gemini-flash' : s.includes('pro') ? 'gemini-pro' : 'gemini';
  return s.match(/^[a-z]+/)?.[0] ?? 'other';
}

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
/** Short token counts like CodexBar: 4.6B, 182M, 13.7M, 950K. One decimal below 100, none above. */
export function compact(n: number): string {
  for (const [v, unit] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) {
    // 0.9995: 999.96M reads as 1B, not 1000M.
    if (Math.abs(n) >= v * 0.9995) {
      const x = n / v;
      return (Math.abs(x) >= 99.95 ? Math.round(x).toString() : x.toFixed(1).replace(/\.0$/, '')) + unit;
    }
  }
  return String(Math.round(n));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Inclusive UTC date range [from, to] as YYYY-MM-DD; `from` is '' for all time. */
export function periodRange(p: Period, now = new Date()): { from: string; to: string; label: string } {
  const to = isoDay(now);
  const back = (n: number) => isoDay(new Date(now.getTime() - n * 864e5));
  if (p === 'day') return { from: to, to, label: `${day(now)}, ${now.getUTCFullYear()}` };
  if (p === 'week') return { from: back(6), to, label: `${day(new Date(now.getTime() - 6 * 864e5))} – ${day(now)}, ${now.getUTCFullYear()}` };
  if (p === 'month') {
    const label = now.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return { from: to.slice(0, 8) + '01', to, label };
  }
  return { from: '', to, label: 'All time since launch' };
}

/**
 * Code board guardrails: a day's shipped lines = min(lines agents wrote, lines committed), capped here, and only
 * for days first synced within the live window. Line counts are easy to pad, so the cap keeps one big day from
 * deciding the board. ponytail: flat cap; per-person baselines if gaming shows up.
 */
export const CODE_DAY_CAP = 3000;
export type CodeSum = { ai: number; committed: number; commits: number };
/** Sums daily line counts in [from, to]. */
export function codeSum(days: { date: string; ai: number; committed: number; commits: number }[], from: string, to: string): CodeSum {
  const s = { ai: 0, committed: 0, commits: 0 };
  for (const d of days) if (d.date >= from && d.date <= to) { s.ai += d.ai; s.committed += d.committed; s.commits += d.commits; }
  return s;
}
/** Share of committed lines the agents wrote, capped at 100 (agents also write code that never gets committed). */
export const aiShare = (c: CodeSum) => (c.committed ? Math.min(100, Math.round((c.ai / c.committed) * 100)) : null);
/** "7.1K lines committed this week · ~89% written by agents", or '' with nothing committed. For profile headers and share text. */
export const codeLine = (c: CodeSum) => (c.committed ? `${compact(c.committed)} lines committed this week · ~${aiShare(c)}% written by agents` : '');
const int = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= max;
/** One uploaded day of line counts: { date, ai_lines, commit_lines, commits }, sane bounds, not in the future. */
export function validCodeDay(d: any, today: string): boolean {
  return !!d && typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && d.date <= today
    && int(d.ai_lines, 1e6) && int(d.commit_lines, 1e6) && int(d.commits, 1e4);
}

export type ModelRow = { model: string; tokens: number; lastUsed: string };
/** Tokens per model in [from, to] with the last day each was used, most tokens first. Dates are inclusive UTC days. */
export function modelRows(recs: { model: string; date: string; total: number }[], from: string, to: string): ModelRow[] {
  const m = new Map<string, ModelRow>();
  for (const r of recs) {
    if (r.date < from || r.date > to || !r.total) continue;
    const x = m.get(r.model) ?? { model: r.model, tokens: 0, lastUsed: r.date };
    x.tokens += r.total; if (r.date > x.lastUsed) x.lastUsed = r.date;
    m.set(r.model, x);
  }
  return [...m.values()].sort((a, b) => b.tokens - a.tokens);
}

export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 6e4));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  const d = Math.round(m / 1440);
  return d === 1 ? '1 day ago' : `${d} days ago`;
}

/** A leaderboard entrant. `u` maps "provider|family" → tokens already summed for the chosen period. */
export type Dev = {
  id: string; name: string; handle?: string; country: string; profession?: string; sync: string; u: Record<string, number>; verified?: Verifier[]; livePct?: number;
  /** Same keys as `u`: output-equivalent tokens (lib/usage-value.ts WATER_WEIGHTS), the base of the water estimate. */
  w?: Record<string, number>;
  /** "provider|family|raw model id" → tokens, for the row's top model. */
  m?: Record<string, number>;
  /** Line counts in the period (CLI 0.8+); absent when none were synced. shipped = Code board score (see CODE_DAY_CAP). */
  c?: { ai: number; committed: number; shipped: number };
};

export type Row = {
  rank: number; name: string; handle?: string; isMe: boolean; isSample: boolean; countryName: string;
  tokens: number; source: string; sync: string; verified: Verifier[];
  /** Share of the counted tokens that was live-tracked (synced as it happened) or provider-verified. */
  livePct: number;
  /** Output-equivalent tokens for the same filters; the UI turns it into litres. */
  oe: number;
  /** Raw id of the model with the most tokens under the same filters ('' when unknown). */
  model: string;
  /** Key from lib/professions.ts, '' when not chosen. */
  profession: string;
  /** Lines committed in the period and the share agents wrote (null when nothing was committed). Shown, not ranked. */
  committed: number; aiPct: number | null;
  /** Code board: committed lines the agents wrote, from live-synced days, capped per day; and that per 1M tokens. */
  shipped: number; perM: number;
};

export function board(f: Filters, devs: Dev[], meId?: string): Row[] {
  return devs
    .filter((d) => (!f.country || d.country === f.country) && (!f.verified || d.verified?.length))
    .map((d) => {
      let t = 0, oe = 0;
      const used = new Set<Provider>();
      for (const [key, v] of Object.entries(d.u)) {
        const [p, fam] = key.split('|') as [Provider, string];
        if (f.provider && p !== f.provider) continue;
        if (f.model && fam !== f.model) continue;
        if (v > 0) { t += v; oe += d.w?.[key] ?? 0; used.add(p); }
      }
      let model = '', best = 0;
      for (const [key, v] of Object.entries(d.m ?? {})) {
        const [p, fam, id] = key.split('|');
        if ((f.provider && p !== f.provider) || (f.model && fam !== f.model)) continue;
        if (v > best) { best = v; model = id; }
      }
      return { d, t, oe, used, model };
    })
    // Water: lowest estimated water per token first, among entrants with enough usage and a water figure.
    .filter((x) => x.t > 0 && (f.metric !== 'water' || (x.t >= WATER_MIN[f.period] && x.oe > 0)) && (f.metric !== 'code' || (x.d.c?.shipped ?? 0) > 0))
    .sort((a, b) => (f.metric === 'water' ? a.oe / a.t - b.oe / b.t : f.metric === 'code' ? b.d.c!.shipped - a.d.c!.shipped || b.t - a.t : b.t - a.t))
    .map((x, i) => ({
      rank: i + 1, name: x.d.name, handle: x.d.handle, isMe: x.d.id === meId, isSample: x.d.id.startsWith('sample:'),
      countryName: COUNTRY[x.d.country] ?? x.d.country, tokens: Math.round(x.t),
      source: PROVIDERS.filter((p) => x.used.has(p)).map((p) => PROVIDER_NAME[p]).join(' + '),
      sync: x.d.sync, verified: x.d.verified ?? [], livePct: x.d.livePct ?? 0, oe: Math.round(x.oe), model: x.model, profession: x.d.profession ?? '',
      committed: x.d.c?.committed ?? 0, aiPct: x.d.c ? aiShare({ ...x.d.c, commits: 0 }) : null,
      shipped: x.d.c?.shipped ?? 0, perM: x.t ? Math.round(((x.d.c?.shipped ?? 0) / x.t) * 1e7) / 10 : 0,
    }));
}

// ponytail: fake developers so the board isn't empty while testing; the server drops them when SAMPLE_DATA=0.
const SAMPLE: [string, string, string, Record<string, number>][] = [
  ['Nadia Rahman', 'BD', '2 min ago', { 'claude|claude-opus': 21.4e6, 'claude|claude-sonnet': 26.8e6 }],
  ['Leo Fischer', 'DE', '1 h ago', { 'codex|gpt': 31.2e6, 'claude|claude-sonnet': 8.7e6 }],
  ['Priya Menon', 'IN', '18 min ago', { 'claude|claude-sonnet': 24.1e6, 'gemini|gemini-pro': 3.3e6 }],
  ['Sam Ortiz', 'US', '6 h ago', { 'codex|gpt': 14.6e6, 'codex|gpt-mini': 5.2e6 }],
  ['Aiko Tanaka', 'JP', '9 min ago', { 'claude|claude-opus': 11.9e6, 'opencode|kimi': 6.3e6 }],
  ['Farhan Kabir', 'BD', '35 min ago', { 'pi|glm': 15.2e6, 'codex|gpt-mini': 1.1e6 }],
  ['Chloé Martin', 'FR', '3 h ago', { 'claude|claude-haiku': 4.2e6, 'claude|claude-sonnet': 9.9e6 }],
  ['Mateus Silva', 'BR', '12 min ago', { 'opencode|qwen': 12.8e6 }],
  ['Ifeoma Obi', 'NG', '1 h ago', { 'claude|claude-opus': 7.4e6, 'muse|llama': 3.9e6 }],
  ['Arjun Rao', 'IN', '2 days ago', { 'gemini|gemini-flash': 6.1e6, 'claude|claude-haiku': 2.2e6 }],
  ['Emma Walsh', 'GB', '27 min ago', { 'pi|kimi': 7.6e6 }],
  ['Karim Haddad', 'AE', '5 h ago', { 'codex|gpt': 4.4e6, 'claude|claude-opus': 2.1e6 }],
];
const FACTOR: Record<Period, number> = { month: 1, week: 0.26, day: 0.04, all: 5.4 };
/** A plausible model id per sample family, so sample rows show a top model too. */
const SAMPLE_MODEL: Record<string, string> = {
  'claude-opus': 'claude-opus-5-5', 'claude-sonnet': 'claude-sonnet-5-5', 'claude-haiku': 'claude-haiku-5-5', gpt: 'gpt-6.3-astra', 'gpt-mini': 'gpt-5-codex-mini',
  'gemini-pro': 'gemini-4-argon', 'gemini-flash': 'gemini-3-flash', kimi: 'kimi-k2.6:cloud', glm: 'glm-5.2', qwen: 'qwen/qwen3.5-9b', llama: 'llama-4',
};

export function sampleDevs(p: Period): Dev[] {
  return SAMPLE.map(([name, country, sync, u], i) => {
    const shape = p === 'month' ? 1 : 1 + ((i % 5) - 2) * 0.03; // non-month periods aren't a pure rescale
    const scaled = Object.fromEntries(Object.entries(u).map(([m, v]) => [m, v * FACTOR[p] * shape]));
    const verified = ([['claude'], ['codex'], [], ['codex'], ['claude', 'cursor'], [], [], [], ['claude'], [], [], []] as Verifier[][])[i];
    // Output-equivalent tokens per token, 0.012–0.078: cache-heavy samples rank high on the water board.
    const w = Object.fromEntries(Object.entries(scaled).map(([m, v]) => [m, v * (0.012 + ((i * 7) % 12) * 0.006)]));
    const m = Object.fromEntries(Object.entries(scaled).map(([k, v]) => [`${k}|${SAMPLE_MODEL[k.split('|')[1]] ?? k.split('|')[1]}`, v]));
    const profession = ['ml-engineer', 'backend-developer', 'full-stack-developer', 'devops-engineer', 'ui-ux-designer', 'software-developer', 'frontend-developer', 'data-scientist', 'mobile-developer', 'student', 'designer', ''][i];
    return { id: `sample:${i}`, name, country, profession, sync, u: scaled, w, m, verified, livePct: [100, 92, 40, 100, 100, 75, 0, 60, 100, 15, 88, 50][i] };
  });
}

/** Where a share link points: someone's Usage tab when their usage is public, otherwise the leaderboard. */
export const sharePath = (handle: string | null | undefined, isPublic: boolean) => (handle && isPublic ? `/u/${handle}?tab=usage` : '/leaderboard');

// ---- share snapshot ----
export type SnapOpts = {
  style: 'terminal' | 'json'; theme: 'dark' | 'light'; frame: 'indigo' | 'teal' | 'plain';
  size: 'landscape' | 'square'; period: 'month' | 'all'; rank: boolean; models: boolean; country: boolean;
  value?: boolean; water?: boolean;
};
export type Seg = { t: string; c: string };
/** What the snapshot shows for one period; built from the profile stats the server returns. */
export type SnapStats = {
  total: number; rankCountry: number | null; rankGlobal: number | null; active: string;
  models: [string, number][]; periodArg: string;
  /** Preformatted by the caller (lib/usage-value.ts): API value at list prices, and the water estimate range. */
  value?: string; water?: string;
};

export const PALETTE = {
  dark: { bg: '#111827', text: '#E2E8F0', muted: '#94A3B8', key: '#A5B4FC', num: '#5EEAD4', str: '#FCD34D', rule: '#1F2937', dots: '#475569' },
  light: { bg: '#FFFFFF', text: '#111827', muted: '#475569', key: '#4338CA', num: '#0F766E', str: '#B45309', rule: '#E2E8F0', dots: '#CBD5E1' },
};
export const FRAMES = { indigo: { frame: '#4F46E5', foot: '#FFFFFF' }, teal: { frame: '#0F766E', foot: '#FFFFFF' }, plain: { frame: '#E2E8F0', foot: '#111827' } };

export function snapshot(o: SnapOpts, name: string, countryCode: string, st: SnapStats) {
  const P = PALETTE[o.theme];
  const country = COUNTRY[countryCode] ?? countryCode;
  const mTot = st.models.reduce((a, m) => a + m[1], 0) || 1;
  const hasRank = o.rank && st.rankGlobal !== null;
  const hasValue = !!o.value && !!st.value, hasWater = !!o.water && !!st.water;
  // Model rows get whatever lines are left, so the card never clips its footer (landscape fits 11, square 15).
  const room = (used: number) => Math.max(0, Math.min(4, (o.size === 'landscape' ? 11 : 15) - used));
  const rankTxt = o.country && st.rankCountry !== null ? `#${st.rankCountry} ${country} · #${st.rankGlobal} global` : `#${st.rankGlobal} global`;
  const s = (t: string, c: string): Seg => ({ t, c });
  const lines: Seg[][] = [];

  if (o.style === 'terminal') {
    lines.push([s('$ ', P.key), s('agentusage status --period ' + st.periodArg, P.text)], []);
    lines.push([s('developer  ', P.muted), s(name + (o.country ? ' · ' + country : ''), P.text)]);
    lines.push([s('reported   ', P.muted), s(fmt(st.total), P.num), s(' tokens', P.text)]);
    if (hasRank) lines.push([s('rank       ', P.muted), s(rankTxt, P.text)]);
    lines.push([s('active     ', P.muted), s(st.active, P.text)]);
    if (hasValue) lines.push([s('api value  ', P.muted), s(st.value!, P.num), s(' at list prices', P.text)]);
    if (hasWater) lines.push([s('water      ', P.muted), s(st.water!, P.num), s(' (est. range)', P.text)]);
    if (o.models) st.models.slice(0, room(lines.length + 2)).forEach(([m, v], i) => {
      const pct = Math.round((v / mTot) * 100);
      lines.push([s(i === 0 ? 'models     ' : '           ', P.muted), s(m.slice(0, 18).padEnd(19), P.text), s('█'.repeat(Math.max(1, Math.round(pct / 6))), P.key), s(' ' + pct + '%', P.num)]);
    });
    lines.push([], [s('# locally reported · UTC', P.muted)]);
  } else {
    const kv = (k: string, v: string, vc: string, last = false, ind = '  ') => [s(`${ind}"${k}"`, P.key), s(': ', P.text), s(v, vc), s(last ? '' : ',', P.text)];
    lines.push([s('{', P.text)], kv('developer', `"${name}"`, P.str));
    if (o.country) lines.push(kv('country', `"${countryCode}"`, P.str));
    lines.push(kv('period', `"${st.periodArg}"`, P.str), kv('reported_tokens', String(st.total), P.num));
    if (hasRank) lines.push(kv('rank', o.country && st.rankCountry !== null ? `{ "country": ${st.rankCountry}, "global": ${st.rankGlobal} }` : `{ "global": ${st.rankGlobal} }`, P.num));
    if (hasValue) lines.push(kv('api_value', `"${st.value} at list prices"`, P.str));
    if (hasWater) lines.push(kv('water_estimate_range', `"${st.water}"`, P.str));
    const ms = o.models ? st.models.slice(0, room(lines.length + 4)) : [];
    if (ms.length) {
      lines.push([s('  "models"', P.key), s(': {', P.text)]);
      ms.forEach(([m, v], i) => lines.push(kv(m, String(Math.round(v)), P.num, i === ms.length - 1, '    ')));
      lines.push([s('  },', P.text)]);
    }
    lines.push(kv('source', '"locally reported"', P.str, true), [s('}', P.text)]);
  }

  const postText = `My AI coding-agent usage ${o.period === 'all' ? 'so far' : 'this month'}: ${compact(st.total)} reported tokens` +
    (hasRank ? ', ' + (o.country && st.rankCountry !== null ? `#${st.rankCountry} in ${country}` : `#${st.rankGlobal} global`) : '') +
    (hasValue ? `, worth ${st.value} at API prices` : '') + (hasWater ? `, ${st.water} of water by published estimates` : '') + '.';
  return { lines, postText, title: o.style === 'terminal' ? 'agentusage — zsh' : 'usage.json' };
}

export const handleOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'me';
