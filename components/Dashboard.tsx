'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type MeResponse } from '@/lib/api';
import { ago } from '@/lib/data';
import { StandingCard } from './GetRanked';
import { CountryOptions } from './Onboarding';
import { useMe } from './Shell';

const NAV = [
  { href: '/dashboard/writing', label: 'Writing' },
  { href: '/dashboard/profile', label: 'Profile and projects' },
  { href: '/dashboard/usage', label: 'Usage and devices' },
  { href: '/dashboard/privacy', label: 'Privacy' },
];

// Local to the dashboard: a sidebar on desktop, a horizontal list on phones.
const CSS = `
.dash { max-width: 1168px; margin: 0 auto; padding: 32px 24px 72px; display: flex; align-items: flex-start; gap: 28px; }
.dash-nav { flex: 0 0 220px; display: flex; flex-direction: column; gap: 2px; }
.dash-main { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 24px; }
@media (max-width: 900px) {
  .dash { flex-direction: column; align-items: stretch; padding: 20px 16px 48px; gap: 16px; }
  .dash-nav { flex: none; flex-direction: row; overflow-x: auto; padding-bottom: 8px; border-bottom: 1px solid var(--border); }
  .dash-nav .navlink { flex: none; }
}`;

/** Signed-in area with a handle; everything under /dashboard renders inside this. */
export function DashboardShell({ children }: { children: React.ReactNode }) {
  const { me } = useMe();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (me === null) router.replace(`/signin?next=${encodeURIComponent(path)}`);
    else if (me && !me.user.handle) router.replace('/onboarding');
  }, [me, path, router]);
  if (!me?.user.handle) return <div style={{ minHeight: '60vh' }} />;
  return (
    <div className="dash">
      <style>{CSS}</style>
      <nav className="dash-nav" aria-label="Dashboard">
        {NAV.map((n) => (
          <Link key={n.href} className="navlink" href={n.href} aria-current={path.startsWith(n.href) ? 'page' : undefined}>{n.label}</Link>
        ))}
      </nav>
      <div className="dash-main">{children}</div>
    </div>
  );
}

const STALE_MS = 24 * 3600e3;

/** The design's status card row: Companion and Leaderboard (Portfolio comes with Phase 2). */
export function CompanionCard() {
  const me = useMe().me!;
  const active = me.devices.filter((d) => !d.revoked);
  const last = active.map((d) => d.lastSync).filter((s) => !!s).sort().at(-1) ?? null;
  const [label, cls] = !active.length ? ['Not connected', 'b-neutral']
    : !last ? ['Waiting for first sync', 'b-partial']
    : Date.now() - Date.parse(last) > STALE_MS ? ['Sync is stale', 'b-partial'] : ['Connected', 'b-connected'];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(320px, 100%), 1fr))', gap: 16 }}>
      <div className="card" style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
          <span className="label">Companion</span>
          <span className={`badge ${cls}`}>{label}</span>
        </div>
        {active.length ? (
          <>
            <span style={{ fontSize: 14, overflowWrap: 'anywhere' }}>{active.map((d) => d.name).join(', ')}</span>
            <span className="cap">{last ? `Last sync ${ago(last)}` : 'Paired, waiting for the first sync'} · Locally reported · UTC</span>
            <div className="row" style={{ gap: 8 }}>
              <Link className="btn btn-secondary btn-sm" href="/dashboard/usage">Manage</Link>
              <Link className="btn btn-secondary btn-sm" href={`/u/${me.user.handle}?tab=usage`}>See usage</Link>
            </div>
          </>
        ) : (
          <>
            <span style={{ fontSize: 14 }}>Pair the open-source companion to report your coding-agent usage.</span>
            <span className="cap">It sends token counts, model names and UTC dates, never prompts or code.</span>
            <div className="row"><Link className="btn btn-primary btn-sm" href="/connect">Connect the CLI</Link></div>
          </>
        )}
      </div>
      <StandingCard me={me} />
    </div>
  );
}

export function Privacy() {
  const { me, setMe } = useMe();
  const u = me!.user;
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const save = (b: { isPublic?: boolean; country?: string }) => {
    setMsg('');
    api<MeResponse>('/me', 'PATCH', b).then((m) => { setMe(m); setError(''); setMsg('Saved'); }).catch((e) => setError(e.message));
  };
  return (
    <>
      <h1 className="title">Privacy</h1>
      <div className="card col" style={{ padding: 24, gap: 20 }}>
        <label style={{ display: 'flex', gap: 12, alignItems: 'flex-start', cursor: 'pointer' }}>
          <input type="checkbox" className="check" checked={u.isPublic} onChange={() => save({ isPublic: !u.isPublic })} style={{ flex: 'none', marginTop: 2 }} />
          <span className="col" style={{ gap: 4 }}>
            <span style={{ fontWeight: 500, fontSize: 15 }}>Show my agent usage publicly (leaderboard and the Usage tab on your profile)</span>
            <span className="muted" style={{ fontSize: 14, lineHeight: '20px' }}>
              Visitors see your reported token totals, models, last sync and live-tracked share. Turned off, you leave the leaderboard and your profile says you keep usage private. Your daily chart is only ever shown to you.
            </span>
          </span>
        </label>
        <label className="field" style={{ maxWidth: 360 }}>
          <span className="field-label">Country</span>
          <select className="select" value={u.country ?? ''} onChange={(e) => save({ country: e.target.value })}>
            {!u.country && <option value="" disabled>Choose a country</option>}
            <CountryOptions />
          </select>
          <span className="cap">Self-reported. Decides which country board you appear on.</span>
        </label>
        <div role="status">{msg && <span className="ok">{msg}</span>}</div>
        {error && <p role="alert" className="err">{error}</p>}
      </div>
      <div className="grid g2" style={{ gap: 16 }}>
        <div className="card col prose" style={{ padding: 24, gap: 10 }}>
          <h2 className="h-card" style={{ margin: 0 }}>Always public</h2>
          <ul>
            <li>Your name, handle, headline, about, location and links</li>
            <li>Verified account badges</li>
            <li>Your projects</li>
            <li>Published posts and your comments</li>
          </ul>
        </div>
        <div className="card col prose" style={{ padding: 24, gap: 10 }}>
          <h2 className="h-card" style={{ margin: 0 }}>Never public</h2>
          <ul>
            <li>Your prompts, code and conversations. The companion only sends token counts, model names and UTC dates.</li>
            <li>Your email address</li>
            <li>Drafts and unpublished posts</li>
          </ul>
        </div>
      </div>
    </>
  );
}
