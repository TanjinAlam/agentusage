import type { Metadata } from 'next';
import type { CSSProperties } from 'react';
import { cache } from 'react';
import Link from 'next/link';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { codeDays, devices, profiles, records } from '@/lib/db';
import { monthYear, normalizeHandle, shortDate } from '@/lib/community';
import { postsBy, projectsOf, publicUser, type PostCard, type ProjectView } from '@/lib/community-api';
import { sessionProfile } from '@/lib/http';
import { stats } from '@/lib/server';
import { ago, aiShare, codeLine, codeSum, compact, fmt, periodRange, isoDay, PROVIDER_NAME, sharePath, VERIFIERS, type Provider, type Verifier } from '@/lib/data';
import { fmtLitresRange, outputEquivalent, summarize, usd, waterRange } from '@/lib/usage-value';
import { Avatar, Icon } from '@/components/ui';
import { SegLinks } from '@/components/Rankings';
import { modelName } from '@/lib/rankings';
import { ShareButton } from '@/components/PublicProfileShare';

export const dynamic = 'force-dynamic';

const TABS = [['overview', 'Overview'], ['projects', 'Projects'], ['writing', 'Writing'], ['usage', 'Usage']] as const;
type Tab = (typeof TABS)[number][0];

const load = cache((raw: string) => profiles.findOne({ handle: normalizeHandle(raw) }));
/** This week's line counts as a one-liner for the header, share text and link previews; '' when private or none. */
const weekCode = cache(async (userId: string) => {
  const { from, to } = periodRange('week');
  return codeLine(codeSum(await codeDays.find({ userId, date: { $gte: from, $lte: to } }).toArray(), from, to));
});

export async function generateMetadata({ params }: { params: Promise<{ handle: string }> }): Promise<Metadata> {
  const p = await load((await params).handle);
  if (!p?.handle) return { title: 'Profile not found · Agent Usage' };
  const title = `${p.displayName || p.handle} (@${p.handle}) · Agent Usage`;
  const description = [p.headline, p.isPublic ? await weekCode(p._id) : ''].filter(Boolean).join(' · ') || undefined;
  return {
    title, description,
    openGraph: { type: 'profile', siteName: 'Agent Usage', title, description, url: `/u/${p.handle}` },
    twitter: { card: 'summary_large_image', title, description },
  };
}

/** What a visitor may see of someone's usage: only computed when usage is public. */
async function publicUsage(userId: string) {
  const since = isoDay(new Date(Date.now() - 29 * 864e5));
  const [sum, providers] = await Promise.all([
    records.aggregate<{ t: number }>([{ $match: { userId, date: { $gte: since } } }, { $group: { _id: null, t: { $sum: '$total' } } }]).toArray(),
    records.distinct('provider', { userId }) as Promise<Provider[]>,
  ]);
  return { days30: sum[0]?.t ?? 0, providers };
}

const day = (d: string) => shortDate(d).replace(`, ${new Date().getUTCFullYear()}`, '');
const MODEL_PERIODS = [['day', 'Today'], ['week', '7 days'], ['month', 'This month'], ['all', 'All time']] as const;
const lastUsed = (d: string) => { const t = isoDay(new Date()); return d === t ? 'Today' : d === isoDay(new Date(Date.now() - 864e5)) ? 'Yesterday' : day(d); };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const linkText = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
const statusText = (x: ProjectView) => (x.status === 'shipped' && x.shippedAt ? `Shipped ${monthYear(x.shippedAt)}` : x.statusLabel);
const postMeta = (c: PostCard) => [day(c.date), `${c.readMins} min read`, c.tags[0]].filter(Boolean).join(' · ');

const h2: CSSProperties = { margin: 0, fontSize: 18, lineHeight: '26px', fontWeight: 600 };
const h2sm: CSSProperties = { margin: 0, fontSize: 16, lineHeight: '24px', fontWeight: 600 };
const cardCol = (padding: number | string, gap: number): CSSProperties => ({ padding, display: 'flex', flexDirection: 'column', gap });
const moreLink: CSSProperties = { fontSize: 14, fontWeight: 500, textDecoration: 'none' };
const tabStyle = (on: boolean): CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '0 4px', marginRight: 24, marginBottom: -1,
  borderBottom: `2px solid ${on ? 'var(--ink)' : 'transparent'}`, color: on ? 'var(--ink)' : 'var(--ink-muted)',
  fontSize: 15, fontWeight: 500, textDecoration: 'none',
});

export default async function Page({ params, searchParams }: {
  params: Promise<{ handle: string }>; searchParams: Promise<{ tab?: string | string[]; models?: string | string[] }>;
}) {
  const [{ handle: raw }, sp] = await Promise.all([params, searchParams]);
  const p = await load(raw);
  if (!p?.handle) notFound();
  const tab: Tab = TABS.find(([k]) => k === sp.tab)?.[0] ?? 'overview';
  const viewer = await sessionProfile({ headers: await headers() });
  const own = viewer?._id === p._id;
  const user = publicUser(p);
  const first = user.displayName.split(/\s+/)[0];
  const showUsage = p.isPublic || own;
  // ponytail: stats() also ranks against the whole board (two aggregations per Usage view, like /api/leaderboard);
  // compute the totals without ranks if public profile traffic makes that heavy.
  // ponytail: postsBy caps at 50, so the Writing count tops out there; paginate when someone writes more.
  const [projects, posts, usage, st, devs, code] = await Promise.all([
    projectsOf(p._id), postsBy(p._id),
    p.isPublic ? publicUsage(p._id) : null,
    tab === 'usage' && showUsage ? stats(p) : null,
    tab === 'usage' && showUsage ? devices.find({ userId: p._id }).toArray() : [],
    p.isPublic ? weekCode(p._id) : '',
  ]);
  const verified = (Object.keys(p.verified ?? {}) as Verifier[]).filter((k) => k in VERIFIERS);
  const tools = [...new Set([...projects.flatMap((x) => x.tools), ...(usage?.providers.map((k) => PROVIDER_NAME[k]).filter(Boolean) ?? [])])];
  const site = new URL(process.env.BETTER_AUTH_URL ?? 'https://agentusage.app').host;
  const base = `/u/${p.handle}`;
  const counts: Partial<Record<Tab, number>> = { projects: projects.length, writing: posts.length };
  const joined = monthYear(isoDay(p.createdAt).slice(0, 7));

  return (
    <div className="page" style={{ maxWidth: 1168 }}>
      {own && (
        <div style={{ padding: '10px 14px', borderRadius: 10, background: 'var(--accent-soft)', fontSize: 14, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ overflowWrap: 'anywhere' }}>This is how others see your profile at <span className="mono">{site}{base}</span>.</span>
          <Link href="/dashboard/privacy" style={{ fontWeight: 500 }}>Change what's public</Link>
        </div>
      )}

      <section className="card" aria-labelledby="pname" style={{ padding: 28, display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <Avatar user={user} size={84} />
        <div style={{ flex: '1 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '6px 12px' }}>
            <h1 id="pname" style={{ fontSize: 28, lineHeight: '34px', fontWeight: 600, letterSpacing: '-0.01em', overflowWrap: 'anywhere' }}>{user.displayName}</h1>
            <span className="mono" style={{ fontSize: 14, color: 'var(--ink-muted)' }}>@{p.handle}</span>
          </div>
          {user.headline && <p style={{ fontSize: 17, lineHeight: '26px' }}>{user.headline}</p>}
          <span style={{ fontSize: 14, color: 'var(--ink-muted)' }}>{[user.location, `Joined ${joined}`].filter(Boolean).join(' · ')}</span>
          {code && <Link href={`${base}?tab=usage&models=week`} className="link-quiet" style={{ fontSize: 14, fontWeight: 500 }}><Icon name="code" size={14} /> {code}</Link>}
          {(verified.length > 0 || tools.length > 0) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
              {verified.map((k) => <span key={k} className="badge b-accent"><Icon name="check" size={12} />Verified {VERIFIERS[k]} account</span>)}
              {tools.map((t) => <span key={t} className="tag">{t}</span>)}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {own && <Link className="btn btn-secondary" href="/dashboard/profile">Edit profile</Link>}
          <ShareButton path={sharePath(p.handle, p.isPublic)} text={p.isPublic ? `${user.displayName}'s AI coding agent usage on Agent Usage${code ? `: ${code}` : ''}` : 'The AI coding agent usage leaderboard on Agent Usage'} />
        </div>
      </section>

      <nav aria-label="Profile sections" style={{ display: 'flex', flexWrap: 'wrap', borderBottom: '1px solid var(--border)' }}>
        {TABS.map(([k, label]) => (
          <Link key={k} href={k === 'overview' ? base : `${base}?tab=${k}`} scroll={false} aria-current={k === tab ? 'page' : undefined} style={tabStyle(k === tab)}>
            {label}{counts[k] !== undefined && <span className="mono" style={{ color: 'var(--ink-muted)', fontSize: 13 }}>{counts[k]}</span>}
          </Link>
        ))}
      </nav>

      {tab === 'overview' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 24 }}>
          <div style={{ flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 24 }}>
            {p.about && (
              <div className="card" style={cardCol(24, 10)}>
                <h2 style={h2}>About</h2>
                <p style={{ fontSize: 15, lineHeight: '25px', whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{p.about}</p>
              </div>
            )}
            {projects[0] && (
              <div className="card" style={cardCol(24, 14)}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <h2 style={h2}>Featured project</h2>
                  <Link href={`${base}?tab=projects`} scroll={false} style={moreLink}>All projects</Link>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18 }}>
                  {projects[0].screenshot && (
                    <img src={projects[0].screenshot.url} alt={projects[0].screenshot.alt} style={{ flex: '0 0 180px', width: 180, height: 120, objectFit: 'cover', borderRadius: 10, background: 'var(--bg-subtle)' }} />
                  )}
                  <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ fontSize: 18, fontWeight: 600 }}>{projects[0].name}</span>
                    {projects[0].summary && <span style={{ fontSize: 15, lineHeight: '24px', color: 'var(--ink-muted)' }}>{projects[0].summary}</span>}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      <span className="tag">{statusText(projects[0])}</span>
                      {projects[0].tools.length > 0 && <span className="tag">{projects[0].tools.join(', ')}</span>}
                    </div>
                  </div>
                </div>
              </div>
            )}
            {posts.length > 0 && (
              <div className="card" style={{ padding: '8px 24px 12px' }}>
                <div style={{ padding: '16px 0 4px', display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <h2 style={h2}>Recent writing</h2>
                  <Link href={`${base}?tab=writing`} scroll={false} style={moreLink}>All posts</Link>
                </div>
                {posts.slice(0, 3).map((c) => (
                  <div key={c.id} style={{ padding: '14px 0', borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <Link className="link-quiet serif" href={c.url} style={{ fontSize: 18, lineHeight: '25px', fontWeight: 600 }}>{c.title}</Link>
                    <span className="cap">{postMeta(c)}</span>
                  </div>
                ))}
              </div>
            )}
            {!p.about && !projects.length && !posts.length && (
              <Empty title={own ? 'Your profile is empty' : `${first} hasn't added anything yet`}
                body={own ? 'Add an about, a project or a post, and it shows here.' : 'Projects and posts show here once they add some.'}
                action={own ? { href: '/dashboard/profile', label: 'Edit profile' } : undefined} />
            )}
          </div>
          <aside style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="card" style={cardCol(22, 14)}>
              <h2 style={h2sm}>At a glance</h2>
              <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '10px 12px', fontSize: 14 }}>
                <dt className="muted">Projects</dt><dd className="mono" style={{ margin: 0, fontWeight: 500 }}>{projects.length}</dd>
                <dt className="muted">Public posts</dt><dd className="mono" style={{ margin: 0, fontWeight: 500 }}>{posts.length}</dd>
                {usage && <><dt className="muted">Reported tokens, 30 days</dt><dd className="mono" style={{ margin: 0, fontWeight: 500 }} title={`${fmt(usage.days30)} tokens`}>{compact(usage.days30)}</dd></>}
              </dl>
              <span className="cap">{usage ? 'Locally reported · UTC · Activity, not skill' : 'Agent usage is private.'}</span>
            </div>
            {!!p.links?.length && (
              <div className="card" style={cardCol(22, 10)}>
                <h2 style={h2sm}>Links</h2>
                {p.links.map((l) => <a key={l} className="mono" href={l} rel="me nofollow noopener" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{linkText(l)}</a>)}
              </div>
            )}
          </aside>
        </div>
      )}

      {tab === 'projects' && (projects.length ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(300px, 100%), 1fr))', gap: 20 }}>
          {projects.map((x) => <ProjectCard key={x.id} x={x} />)}
        </div>
      ) : (
        <Empty title="No projects yet" body={own ? 'Add what you have built, with a live link or repository as evidence.' : `${first} hasn't added any projects yet.`}
          action={own ? { href: '/dashboard/profile', label: 'Add a project' } : undefined} />
      ))}

      {tab === 'writing' && (posts.length ? (
        <div className="card" style={{ padding: '4px 28px 8px' }}>
          {posts.map((c, i) => (
            <article key={c.id} style={{ padding: '22px 0', borderTop: i ? '1px solid var(--border)' : 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="cap">{postMeta(c)}</span>
              <h2 className="serif" style={{ fontSize: 22, lineHeight: '29px', fontWeight: 600 }}><Link className="link-quiet" href={c.url}>{c.title}</Link></h2>
              {c.excerpt && <p className="lines-2" style={{ fontSize: 15, lineHeight: '24px', color: 'var(--ink-muted)' }}>{c.excerpt}</p>}
              <span className="cap mono">{plural(c.votes, 'upvote')} · {plural(c.comments, 'comment')}</span>
            </article>
          ))}
        </div>
      ) : (
        <Empty title="No posts yet" body={own ? 'Share a workflow, a lesson or something you shipped.' : `${first} hasn't published anything yet.`}
          action={own ? { href: '/write', label: 'Write a post' } : undefined} />
      ))}

      {tab === 'usage' && (!showUsage ? (
        <div className="card" style={{ padding: '40px 28px', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
          <h2 style={{ fontSize: 20, lineHeight: '28px', fontWeight: 600 }}>{first} keeps agent usage private</h2>
          <p style={{ maxWidth: 560, fontSize: 15, lineHeight: '24px', color: 'var(--ink-muted)' }}>Their projects and writing are public; their usage numbers aren't. That's a normal choice here, and it doesn't affect anything else on the profile.</p>
        </div>
      ) : st && !st.all.total ? (
        <Empty title="No reported usage yet" body={own ? 'Connect the companion and your token counts show here.' : `${first} hasn't reported any usage yet.`}
          action={own ? { href: '/connect', label: 'Connect the CLI' } : undefined} />
      ) : st && (() => {
        const hidden = own && !p.isPublic;
        const lastSync = devs.map((d) => d.lastSync).filter((d) => d !== null).sort((a, b) => b.getTime() - a.getTime())[0];
        const connected = devs.some((d) => !d.revoked);
        const month = st.monthLabel.split(' ')[0];
        // Recent first: the last 7 days unless chosen, falling back to longer periods when they're empty.
        const picked = MODEL_PERIODS.find(([k]) => k === sp.models)?.[0];
        const period = picked ?? (['day', 'week', 'month', 'all'] as const).find((k) => st.byModel[k].length) ?? 'week';
        const models = st.byModel[period];
        const code = st.code[period], share = aiShare(code);
        const periodName = MODEL_PERIODS.find(([k]) => k === period)![1].toLowerCase();
        const maxDay = Math.max(1, ...st.daily.map((d) => d.tokens));
        // List prices only, whatever rates the owner set in their dashboard, so profiles compare like with like.
        const val = summarize(st.month.usage);
        const cards = [
          { v: compact(st.month.total), exact: st.month.total, k: `reported tokens in ${month}` },
          { v: compact(st.all.total), exact: st.all.total, k: 'reported tokens, all time' },
          { v: `${st.month.activeDays} of ${st.daily.length}`, k: `active days in ${month}` },
          ...(val.usd > 0 ? [{ v: usd(val.usd), k: `API value in ${month}, at list prices` }] : []),
          ...(st.month.total ? [{ v: fmtLitresRange(waterRange(outputEquivalent(val.tokens))), k: `water in ${month}, estimated range`, href: '/water' }] : []),
        ];
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 14px', fontSize: 13, color: 'var(--ink-muted)' }}>
              <span className={`badge ${connected ? 'b-connected' : 'b-neutral'}`}>{connected ? 'Connected' : 'Not connected'}</span>
              {lastSync && <span>Last sync {ago(lastSync.toISOString())}</span>}
              <span>{st.evidence.livePct}% live-tracked</span>
              <span>Locally reported · UTC</span>
              {hidden && <span className="badge b-partial">Hidden from visitors</span>}
              {hidden && <Link href="/dashboard/privacy" style={{ fontWeight: 500 }}>Change</Link>}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 16 }}>
              {cards.map((c) => (
                <div key={c.k} className="card" style={cardCol(20, 4)}>
                  <span className="mono" style={{ fontSize: 30, lineHeight: '36px', fontWeight: 500 }} title={c.exact !== undefined ? `${fmt(c.exact)} tokens` : undefined}>{c.v}</span>
                  <span style={{ fontSize: 14, color: 'var(--ink-muted)' }}>{c.k}</span>
                  {'href' in c && c.href && <Link href={c.href} className="cap" style={{ color: 'var(--accent)' }}>How we estimate</Link>}
                  {hidden && <span className="cap" style={{ color: 'var(--partial)' }}>Hidden from visitors</span>}
                </div>
              ))}
            </div>
            {own && (
              <div className="card" style={cardCol(22, 14)}>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
                  <h2 style={h2}>Daily activity</h2>
                  <span className="cap" style={{ color: 'var(--partial)' }}>Only you see this chart</span>
                </div>
                <div role="img" aria-label={`Daily reported tokens in ${st.monthLabel}, active on ${st.month.activeDays} of ${st.daily.length} days`} style={{ height: 140, display: 'flex', alignItems: 'flex-end', gap: 4 }}>
                  {st.daily.map((d) => (
                    <span key={d.date} title={`${day(d.date)}: ${fmt(d.tokens)} tokens`}
                      style={{ flex: '1 1 0', height: `${Math.max(2, Math.round((d.tokens / maxDay) * 100))}%`, borderRadius: '3px 3px 0 0', background: d.tokens ? 'var(--accent)' : 'var(--border)' }} />
                  ))}
                </div>
                <div className="cap" style={{ display: 'flex', justifyContent: 'space-between' }}><span>{day(st.daily[0].date)}</span><span>{day(st.daily.at(-1)!.date)}</span></div>
              </div>
            )}
            <div className="card" style={cardCol(22, 14)}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <h2 style={h2}>Code</h2>
                <SegLinks label="Code period" items={MODEL_PERIODS.map(([k, label]) => ({ key: k, label, href: `${base}?tab=usage&models=${k}`, on: k === period }))} />
              </div>
              {code.ai || code.commits ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))', gap: 16 }}>
                  {[
                    { v: compact(code.committed), exact: `${fmt(code.committed)} lines`, k: `lines committed, ${periodName}` },
                    { v: share === null ? '–' : `~${share}%`, k: 'written by agents' },
                    { v: compact(code.ai), exact: `${fmt(code.ai)} lines`, k: 'lines agents wrote' },
                    { v: fmt(code.commits), k: code.commits === 1 ? 'commit' : 'commits' },
                  ].map((c) => (
                    <div key={c.k} style={cardCol(0, 2)}>
                      <span className="mono" style={{ fontSize: 26, lineHeight: '32px', fontWeight: 500 }} title={c.exact}>{c.v}</span>
                      <span style={{ fontSize: 14, color: 'var(--ink-muted)' }}>{c.k}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-muted)' }}>No code counted {period === 'all' ? 'yet' : `for ${periodName}`}. Line counts need companion 0.8 or later.</p>
              )}
              <p className="cap" style={{ margin: 0 }}>Counted on {own ? 'your' : 'their'} machine: lines added by agent edits in local logs, and {own ? 'your' : 'their'} own git commits in the repos those agents worked in. Lockfiles, build output and very large commits are left out; no code leaves the machine.</p>
            </div>
            <div className="card scroll-x" style={{ padding: '8px 22px 12px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '14px 0 10px' }}>
                <h2 style={h2}>By model</h2>
                <SegLinks label="Model period" items={MODEL_PERIODS.map(([k, label]) => ({ key: k, label, href: `${base}?tab=usage&models=${k}`, on: k === period }))} />
              </div>
              {models.length ? (
                <table className="tbl">
                  <caption className="sr-only">Reported tokens by model, {periodName}</caption>
                  <thead><tr><th scope="col">Model</th><th scope="col" className="num">Reported tokens</th><th scope="col" className="num">Last used</th></tr></thead>
                  <tbody>
                    {models.map((r) => (
                      <tr key={r.model}>
                        <td style={{ overflowWrap: 'anywhere' }}><span style={{ fontWeight: 500 }}>{modelName(r.model)}</span>{modelName(r.model) !== r.model && <span className="mono cap"> {r.model}</span>}</td>
                        <td className="num" title={`${fmt(r.tokens)} tokens`}>{compact(r.tokens)}</td>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>{lastUsed(r.lastUsed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="cap" style={{ padding: '4px 0 12px' }}>No reported usage {period === 'day' ? 'today (UTC) yet' : 'in the last 7 days'}.</p>}
              <p className="cap" style={{ padding: '4px 0 8px' }}>Days are UTC and update on each sync (every 30 minutes with auto-sync).</p>
            </div>
            <p className="cap" style={{ fontSize: 13, lineHeight: '20px' }}>
              Reported tokens come from the open-source companion on {own ? 'your' : `${first}'s`} machine. They show activity, not skill or spend.
              Verification proves the {verified.length ? verified.map((k) => VERIFIERS[k]).join(' and ') + ' ' : ''}account and plan, not the token counts.
            </p>
          </div>
        );
      })())}
    </div>
  );
}

function ProjectCard({ x }: { x: ProjectView }) {
  const evidence = [x.liveUrl && { href: x.liveUrl, label: 'Live app' }, x.repoUrl && { href: x.repoUrl, label: 'Repository' }].filter((e) => !!e);
  return (
    <article className="card" style={cardCol(22, 12)}>
      {x.screenshot && (
        <img src={x.screenshot.url} alt={x.screenshot.alt} style={{ width: '100%', height: 160, objectFit: 'cover', borderRadius: 10, background: 'var(--bg-subtle)' }} />
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}><span className="tag">{statusText(x)}</span><span className="tag">{x.roleLabel}</span></div>
      <h2 style={{ fontSize: 19, lineHeight: '26px', fontWeight: 600 }}>{x.name}</h2>
      {x.summary && <p style={{ fontSize: 15, lineHeight: '24px', color: 'var(--ink-muted)' }}>{x.summary}</p>}
      {x.problem && <p style={{ fontSize: 14, lineHeight: '22px', whiteSpace: 'pre-line' }}>{x.problem}</p>}
      {(x.tools.length > 0 || evidence.length > 0) && (
        <div className="cap" style={{ marginTop: 'auto', paddingTop: 10, borderTop: '1px solid var(--border)', display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
          {x.tools.length > 0 && <span>{x.tools.join(', ')}</span>}
          {evidence.length > 0 && (
            <span>Evidence:{' '}
              {evidence.map((e, i) => (
                <span key={e.href}>{i > 0 && ' · '}<a href={e.href} rel="nofollow noopener" style={{ fontWeight: 500 }}>{e.label}</a></span>
              ))}
            </span>
          )}
        </div>
      )}
    </article>
  );
}

function Empty({ title, body, action }: { title: string; body: string; action?: { href: string; label: string } }) {
  return (
    <div className="card" style={{ padding: '40px 28px', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
      <h2 style={h2}>{title}</h2>
      <p style={{ fontSize: 15, lineHeight: '24px', color: 'var(--ink-muted)' }}>{body}</p>
      {action && <Link className="btn btn-secondary btn-sm" href={action.href} style={{ marginTop: 8 }}>{action.label}</Link>}
    </div>
  );
}
