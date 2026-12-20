'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, type MeResponse, type Stats } from '@/lib/api';
import { ago, compact, COUNTRY, fmt, PROVIDER_NAME, VERIFIERS, type Verifier } from '@/lib/data';
import { GetRanked } from './GetRanked';
import { ShareDialog } from './ShareDialog';
import { LiveBadge } from './Leaderboard';
import { PKG, useMe } from './Shell';
import { UsageValue, UsageValueSkeleton } from './UsageValue';

const STALE_MS = 24 * 3600e3;
const shortDate = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Usage and devices, inside the dashboard (which handles sign-in and onboarding redirects). */
export function Profile() {
  const { me, setMe } = useMe();
  if (!me) return null;
  return <ProfileView me={me} setMe={setMe} />;
}

function ProfileView({ me, setMe }: { me: MeResponse; setMe: (m: MeResponse) => void }) {
  const { user, devices, hasUsage } = me;
  const [stats, setStats] = useState<Stats | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (hasUsage) api<Stats>('/me/stats').then(setStats).catch((e) => setError(e.message)); }, [hasUsage, me]);

  const act = (p: Promise<MeResponse>) => p.then(setMe).catch((e) => setError(e.message));
  const active = devices.filter((d) => !d.revoked);
  const lastSync = active.map((d) => d.lastSync).filter(Boolean).sort().at(-1);
  const m = stats?.month;
  const maxDay = Math.max(1, ...(stats?.daily.map((d) => d.tokens) ?? []));
  const maxModel = m?.models[0]?.[1] ?? 1;

  return (
    <>
      <div className="row wrap-sm" style={{ gap: 20 }}>
        <div className="col grow" style={{ gap: 6 }}>
          <h1 className="title">Usage and devices</h1>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="badge b-neutral">{user.isPublic ? 'Usage is public' : 'Usage is private · not on the leaderboard'}</span>
            <Link href="/dashboard/privacy" style={{ fontSize: 13, fontWeight: 500 }}>Change</Link>
            {hasUsage && (
              <span className="row" style={{ gap: 8, font: '500 13px/18px var(--sans)', color: 'var(--connected)' }}>
                <span className="dot" />Connected<span style={{ fontWeight: 400, color: 'var(--ink-muted)' }}>· last sync {ago(lastSync)}</span>
              </span>
            )}
          </div>
        </div>
        {hasUsage && stats && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setSharing(true)}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 10V2.5M5 5.5l3-3 3 3M3 9.5v3a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            Share snapshot
          </button>
        )}
      </div>
      {error && <p role="alert" style={{ color: 'var(--danger)', fontSize: 14 }}>{error}</p>}

      <GetRanked me={me} />

      {stats && hasUsage && (
        <div className="row wrap-sm" style={{ gap: 12, padding: '12px 16px', border: '1px solid var(--border)', borderRadius: 10, background: '#fff' }}>
          <LiveBadge pct={stats.evidence.livePct} />
          <span style={{ fontSize: 14 }} className="muted">
            {stats.evidence.livePct}% of your usage was synced as it happened or verified by the provider; history uploaded later counts as self-reported.
            {stats.evidence.evidencePct < 100 && ' Some usage came from an older companion without request-level evidence: run '}
            {stats.evidence.evidencePct < 100 && <code style={{ fontFamily: 'var(--mono)' }}>npx {PKG}@latest autosync on</code>}
            {stats.evidence.evidencePct < 100 && ' to update.'}
          </span>
        </div>
      )}

      <Verification user={user} />

      {!hasUsage && (
        <div className="col" style={{ gap: 24 }}>
          <div className="cta-dashed wrap-sm" style={{ padding: 24 }}>
            <div className="col" style={{ gap: 4 }}>
              <div style={{ fontSize: 18, fontWeight: 600 }}>{user.deletedUsageAt ? 'Your usage was deleted.' : 'Connect a tool to appear on the leaderboard.'}</div>
              <div className="muted" style={{ fontSize: 14, lineHeight: '22px' }}>
                {user.deletedUsageAt ? 'Nothing is published for you now. Pair a device again whenever you like.' : 'Install the companion and pair this device. It takes about two minutes.'}
              </div>
            </div>
            <Link className="btn btn-primary" href="/connect">Connect a tool</Link>
          </div>
          <div className="grid g2">
            <div className="card col" style={{ padding: 24, gap: 8 }}>
              <span className="h-card">What you'd share</span>
              <span className="muted" style={{ fontSize: 14, lineHeight: '22px' }}>Usage counts, model names and UTC dates. Your code and conversations stay on your device.</span>
            </div>
            <div className="card col" style={{ padding: 24, gap: 8 }}>
              <span className="h-card">Meanwhile</span>
              <span className="muted" style={{ fontSize: 14, lineHeight: '22px' }}>You can browse the leaderboard and filter by country, provider and model.</span>
              <Link className="btn btn-ghost btn-sm" href="/leaderboard" style={{ alignSelf: 'flex-start', paddingLeft: 0 }}>Explore leaderboard →</Link>
            </div>
          </div>
        </div>
      )}

      {hasUsage && stats && m && (
        <div className="col" style={{ gap: 24 }}>
          <div className="grid g4" style={{ gap: 16 }}>
            <Stat label="This month" value={compact(m.total)} cap={`${fmt(m.total)} reported tokens`} />
            <Stat label={`Rank · ${COUNTRY[user.country ?? '']}`} value={m.rankCountry ? `#${m.rankCountry}` : '—'} cap={user.isPublic ? 'this month, all providers' : 'if your profile were public'} />
            <Stat label="Active days" value={String(m.activeDays)} cap={`of ${stats.daily.length} in ${stats.monthLabel.split(' ')[0]}`} />
            <div className="card col" style={{ padding: 20, gap: 6 }}>
              <span className="field-label">Coverage</span>
              <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {stats.coverage.map((c) => <span key={c.provider} className="badge b-connected">{PROVIDER_NAME[c.provider]} · since {shortDate(c.since)}</span>)}
              </span>
            </div>
          </div>

          <div className="grid g5">
            <div className="card col span3" style={{ padding: 24, gap: 16 }}>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}><span className="h-card">Daily reported tokens</span><span className="cap">{stats.monthLabel} · UTC</span></div>
              <div style={{ height: 160, display: 'flex', alignItems: 'flex-end', gap: 4, borderBottom: '1px solid var(--border)' }}>
                {stats.daily.map((d) => (
                  <div key={d.date} title={`${shortDate(d.date)}: ${compact(d.tokens)} tokens`}
                    style={{ flex: 1, height: Math.max(d.tokens ? 2 : 0, Math.round((d.tokens / maxDay) * 150)), background: 'var(--accent)', borderRadius: '3px 3px 0 0' }} />
                ))}
              </div>
              <div className="row cap" style={{ justifyContent: 'space-between' }}>
                <span>{shortDate(stats.daily[0].date)}</span><span>{shortDate(stats.daily.at(-1)!.date)}</span>
              </div>
            </div>
            <div className="card col span2" style={{ padding: 24, gap: 14 }}>
              <span className="h-card">Model breakdown</span>
              {m.models.slice(0, 6).map(([name, v]) => (
                <div key={name} className="col" style={{ gap: 6 }}>
                  <div className="row" style={{ justifyContent: 'space-between', fontSize: 14 }}><span style={{ fontFamily: 'var(--mono)' }}>{name}</span><span className="num" title={`${fmt(v)} tokens`}>{compact(v)}</span></div>
                  <div style={{ height: 6, background: 'var(--bg-subtle)', borderRadius: 999 }}>
                    <div style={{ height: 6, width: `${Math.round((v / maxModel) * 100)}%`, background: name.startsWith('claude') ? 'var(--accent)' : 'var(--connected)', borderRadius: 999 }} />
                  </div>
                </div>
              ))}
              <span className="cap">Input + cached input + output tokens. Cached tokens are not counted twice.</span>
            </div>
          </div>
          <UsageValue stats={stats} />
        </div>
      )}
      {hasUsage && !stats && !error && <UsageValueSkeleton />}

      {(hasUsage || devices.length > 0) && (
        <div className="card col" style={{ padding: 24, gap: 16 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="h-card">Connected devices</span>
            <Link className="btn btn-ghost btn-sm" href="/connect">Connect another device</Link>
          </div>
          {devices.map((d) => {
            const stale = d.lastSync && Date.now() - Date.parse(d.lastSync) > STALE_MS;
            const status = d.revoked ? 'Disconnected · upload credential revoked'
              : !d.lastSync ? `Paired ${ago(d.pairedAt)} · waiting for first sync`
              : stale ? `Sync is stale · last sync ${ago(d.lastSync)}` : `Connected · last sync ${ago(d.lastSync)}`;
            const color = d.revoked ? 'var(--ink-muted)' : stale || !d.lastSync ? 'var(--partial)' : 'var(--connected)';
            return (
              <div key={d.id} className="row" style={{ gap: 16, padding: '14px 0', borderTop: '1px solid var(--border)' }}>
                <div className="col grow" style={{ gap: 2 }}>
                  <span style={{ fontWeight: 500 }}>{d.name}</span>
                  <span style={{ fontSize: 13, color }}>{status}</span>
                </div>
                <span className="cap">collector {d.version}</span>
                {!d.revoked && <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => act(api<MeResponse>(`/devices/${d.id}/disconnect`, 'POST'))}>Disconnect</button>}
              </div>
            );
          })}
          {hasUsage && (
            <div className="row wrap-sm" style={{ gap: 16, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
              <div className="col grow" style={{ gap: 2 }}>
                <span style={{ fontWeight: 500 }}>Delete my usage</span>
                <span className="muted" style={{ fontSize: 13 }}>Removes every reported record and your leaderboard totals, and disconnects your devices. Your account stays.</span>
              </div>
              {confirming ? (
                <div className="row" style={{ gap: 8 }}>
                  <span style={{ fontSize: 13, color: 'var(--danger)', fontWeight: 500 }}>This can't be undone.</span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirming(false)}>Cancel</button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => { setConfirming(false); act(api<MeResponse>('/me/delete-usage', 'POST')); }}>Delete permanently</button>
                </div>
              ) : (
                <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => setConfirming(true)}>Delete my usage</button>
              )}
            </div>
          )}
        </div>
      )}
      {hasUsage && <p className="cap">Locally reported by your collector, not verified by Anthropic or OpenAI.</p>}

      {sharing && stats && <ShareDialog user={user} stats={stats} onClose={() => setSharing(false)} />}
    </>
  );
}

function Stat({ label, value, cap }: { label: string; value: string; cap: string }) {
  return (
    <div className="card col" style={{ padding: 20, gap: 4 }}>
      <span className="field-label">{label}</span>
      <span style={{ font: '500 30px/36px var(--mono)' }}>{value}</span>
      <span className="cap">{cap}</span>
    </div>
  );
}

const HOW: Record<Verifier, string> = {
  codex: 'Checks the OpenAI signature on your Codex sign-in. Nothing that can act as you is sent.',
  claude: "Sends your Claude Code login once so we can ask Anthropic who you are. It isn't stored.",
  cursor: "Sends your Cursor login once. We read your account and Cursor's own token counts, then discard it.",
};

function Verification({ user }: { user: MeResponse['user'] }) {
  return (
    <div className="card col" style={{ padding: 24, gap: 12 }}>
      <div className="col" style={{ gap: 4 }}>
        <span className="h-card">Verified accounts</span>
        <span className="muted" style={{ fontSize: 14, lineHeight: '22px' }}>
          Prove the Claude, ChatGPT or Cursor account behind your usage. Verified profiles get a badge and skip the new-account wait. Each account can verify one profile.
        </span>
      </div>
      {(Object.keys(VERIFIERS) as Verifier[]).map((k) => {
        const v = user.verified?.[k];
        return (
          <div key={k} className="row wrap-sm" style={{ gap: 16, padding: '12px 0', borderTop: '1px solid var(--border)' }}>
            <div className="col grow" style={{ gap: 2 }}>
              <span style={{ fontWeight: 500 }}>{VERIFIERS[k]}</span>
              <span style={{ fontSize: 13, color: v ? 'var(--connected)' : 'var(--ink-muted)' }}>
                {v
                  ? ['Verified ' + ago(v.verifiedAt), v.plan && `plan ${v.plan}`, v.note, v.emailMatches === false && 'email differs from your profile'].filter(Boolean).join(' · ')
                  : HOW[k]}
              </span>
            </div>
            {!v && <code style={{ font: '400 13px/20px var(--mono)', background: 'var(--bg-subtle)', padding: '6px 10px', borderRadius: 6 }}>npx {PKG} verify {k}</code>}
          </div>
        );
      })}
    </div>
  );
}
