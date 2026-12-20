// Identity and Community rules shared by the API, the pages and the tests. Framework-free.

/** Names that would collide with routes, subdomains or impersonate the site. */
export const RESERVED = new Set([
  'about', 'account', 'admin', 'administrator', 'agentusage', 'agent-usage', 'api', 'app', 'apps', 'assets', 'auth', 'blog',
  'cdn', 'cli', 'community', 'connect', 'contact', 'dashboard', 'dev', 'discord', 'discover', 'docs', 'download', 'email',
  'feed', 'guidelines', 'help', 'home', 'launch', 'launches', 'leaderboard', 'login', 'logout', 'mail', 'me', 'mod',
  'moderator', 'new', 'news', 'notifications', 'onboarding', 'p', 'portfolio', 'portfolios', 'post', 'posts', 'privacy',
  'profile', 'root', 'search', 'security', 'settings', 'signin', 'signout', 'signup', 'staff', 'static', 'status',
  'support', 'system', 'team', 'templates', 'terms', 'test', 'u', 'user', 'users', 'write', 'www',
]);

export const HANDLE_RULES = '3 to 30 characters: lowercase letters, numbers and hyphens.';

export const normalizeHandle = (h: string) => h.trim().toLowerCase().replace(/^@/, '');

/** Why a handle can't be used, or null when it can (availability is checked separately). */
export function handleProblem(h: string): string | null {
  if (h.length < 3) return 'Use at least 3 characters.';
  if (h.length > 30) return 'Use at most 30 characters.';
  if (!/^[a-z0-9-]+$/.test(h)) return 'Use only lowercase letters, numbers and hyphens.';
  if (/^-|-$|--/.test(h)) return "Hyphens can't be at the start or end, or next to each other.";
  if (RESERVED.has(h)) return "That name is reserved. Try another.";
  return null;
}

/** Candidate alternatives for a taken handle, best first. The caller filters out taken ones. */
export function handleCandidates(h: string, displayName = ''): string[] {
  const base = h.replace(/-+$/, '').slice(0, 24) || 'builder';
  const parts = displayName.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean);
  const out = [
    parts.length > 1 ? `${parts[0]}-${parts[parts.length - 1]}` : '',
    parts.length > 1 ? `${parts[0]}${parts[parts.length - 1][0]}` : '',
    `${base}-builds`, `${base}-dev`, `${base}-codes`, `${base}${new Date().getUTCFullYear() % 100}`,
  ];
  return [...new Set(out.filter((c) => c && c !== h && !handleProblem(c)))];
}

/** A starting handle for someone who never picked one, from their name, else their email's local part. */
export function autoHandle(displayName: string, email = ''): string {
  const slug = (t: string) => t.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, '');
  const h = [slug(displayName), slug(email.split('@')[0])].find((c) => c.length >= 3 && !handleProblem(c));
  return h ?? 'builder';
}

/** URL-friendly title. Titles in non-Latin scripts fall back to "post"; the stable post ID makes URLs unique. */
export function slugify(title: string): string {
  return title.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '') || 'post';
}

/** Topic labels shown as feed filters; tool names are tags too. A post picks up to three. */
export const TOPICS = ['Questions', 'Workflows', 'Showcase', 'Lessons learned'] as const;
export const TOOL_TAGS = ['Claude Code', 'Codex', 'Cursor', 'Pi', 'OpenCode', 'Gemini CLI', 'Muse Code'] as const;
export const TAGS: readonly string[] = [...TOPICS, ...TOOL_TAGS];
export const MAX_TAGS = 3;

export const GOALS = {
  showcase: { label: 'Show my work', desc: 'Projects first, for anyone who finds you.' },
  clients: { label: 'Find clients', desc: 'Services, case studies and a way to reach you.' },
  role: { label: 'Find a role', desc: 'Experience and technical depth for hiring teams.' },
  workflows: { label: 'Share how I build', desc: 'Writing and workflows up front.' },
} as const;

export const PROJECT_STATUS = { shipped: 'Shipped', 'in-progress': 'In progress', prototype: 'Prototype' } as const;
export const PROJECT_ROLE = { solo: 'Solo builder', lead: 'Lead', contributor: 'Contributor' } as const;
export const PROJECT_TOOLS = ['Claude Code', 'Codex', 'Cursor', 'Pi', 'OpenCode', 'Gemini CLI', 'Muse Code', 'GitHub Copilot', 'Windsurf', 'Lovable', 'v0', 'Bolt'] as const;

export const DAY = 864e5;
export type FeedSort = 'latest' | 'top';

/** Mongo filter and sort for the public feed. Drafts, unpublished and removed posts never match. */
export function feedQuery(o: { sort: FeedSort; q?: string; tag?: string; now?: Date }) {
  const filter: Record<string, unknown> = { status: 'published', removed: { $ne: true } };
  if (o.sort === 'top') filter.firstPublishedAt = { $gte: new Date((o.now ?? new Date()).getTime() - 7 * DAY) };
  if (o.tag) filter['published.tags'] = o.tag;
  const q = o.q?.trim().slice(0, 80);
  if (q) {
    // ponytail: unanchored regex scans the published posts; switch to a text index once there are many thousands.
    const re = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    filter.$or = [{ 'published.title': re }, { 'published.excerpt': re }, { 'published.tags': re }];
  }
  const sort: Record<string, 1 | -1> = o.sort === 'top' ? { votes: -1, firstPublishedAt: -1, _id: -1 } : { firstPublishedAt: -1, _id: -1 };
  return { filter, sort };
}

/**
 * Who hears about a new comment: the post's author, and for a reply the author of the comment replied to.
 * Nobody is notified about their own action, and one person in both roles gets a single "reply".
 */
export function commentRecipients(actorId: string, postAuthorId: string, parentAuthorId: string | null): { id: string; type: 'comment' | 'reply' }[] {
  const out: { id: string; type: 'comment' | 'reply' }[] = [];
  if (parentAuthorId && parentAuthorId !== actorId) out.push({ id: parentAuthorId, type: 'reply' });
  if (postAuthorId !== actorId && postAuthorId !== parentAuthorId) out.push({ id: postAuthorId, type: 'comment' });
  return out;
}

export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

/** A stable avatar colour per person, from the design's palette (all pass 4.5:1 with white text). */
const AVATAR = ['#4F46E5', '#1D4ED8', '#0369A1', '#0F766E', '#B45309', '#7C3AED', '#BE185D', '#334155'];
export function avatarColor(seed: string): string {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR[h % AVATAR.length];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Oct 15, 2026" in UTC, so server and browser agree. */
export const shortDate = (d: Date | string) => { const x = new Date(d); return `${MONTHS[x.getUTCMonth()]} ${x.getUTCDate()}, ${x.getUTCFullYear()}`; };
export const monthYear = (ym: string) => { const [y, m] = ym.split('-').map(Number); return y && m ? `${MONTHS[m - 1]} ${y}` : ''; };

/** "12 min ago", "Yesterday", or a date, for comments and notifications. */
export function when(d: Date | string, now = Date.now()): string {
  const s = Math.max(0, (now - new Date(d).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return 'Yesterday';
  return shortDate(d).replace(`, ${new Date(now).getUTCFullYear()}`, '');
}
