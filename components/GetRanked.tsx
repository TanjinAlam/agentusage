'use client';
import Link from 'next/link';
import type { MeResponse } from '@/lib/api';
import { getRankedSteps, standingBadge } from '@/lib/standing';
import { PKG } from './Shell';
import { CopyButton } from './ToolkitClient';
import { Icon } from './ui';

const CONTACT = 'piash.tanjin@gmail.com'; // ponytail: same inbox as the Privacy page; a review form when email doesn't scale

/** Dashboard card: where you stand on the leaderboard and a link to what's left to do. */
export function StandingCard({ me }: { me: MeResponse }) {
  const steps = getRankedSteps(me, PKG);
  const left = steps.filter((s) => !s.done);
  const [label, cls] = standingBadge(me);
  return (
    <div className="card" style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
        <span className="label">Leaderboard</span>
        <span className={`badge ${cls}`}>{label}</span>
      </div>
      <span style={{ fontSize: 14 }}>{left.length ? `Next: ${left[0].title.charAt(0).toLowerCase() + left[0].title.slice(1)}` : "You're set: live-tracked, verified and ranked."}</span>
      <span className="cap">{steps.length - left.length} of {steps.length} steps done</span>
      <div className="row" style={{ gap: 8 }}>
        {left.length
          ? <Link className="btn btn-primary btn-sm" href="/dashboard/usage#get-ranked">{me.status === 'review' ? 'See why and fix it' : 'What to do'}</Link>
          : <Link className="btn btn-secondary btn-sm" href="/leaderboard">See the leaderboard</Link>}
      </div>
    </div>
  );
}

/** The checklist on Usage and devices; hidden once everything is done. */
export function GetRanked({ me }: { me: MeResponse }) {
  const steps = getRankedSteps(me, PKG);
  if (steps.every((s) => s.done)) return null;
  const review = `mailto:${CONTACT}?subject=${encodeURIComponent(`Review request: @${me.user.handle}`)}`;
  return (
    <section id="get-ranked" className="card col" style={{ padding: 24, gap: 4, scrollMarginTop: 80 }} aria-labelledby="get-ranked-title">
      <span id="get-ranked-title" className="h-card">Get on the leaderboard properly</span>
      <span className="muted" style={{ fontSize: 14, lineHeight: '22px', marginBottom: 8 }}>Each step makes your numbers more trustworthy. Done steps are ticked.</span>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {steps.map((s, i) => (
          <li key={s.key} className="row" style={{ gap: 14, alignItems: 'flex-start', padding: '14px 0', borderTop: '1px solid var(--border)' }}>
            <span aria-hidden="true" style={{
              flex: 'none', width: 24, height: 24, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', font: '600 12px/1 var(--sans)',
              background: s.done ? 'var(--connected-soft)' : s.key === 'review' ? 'var(--partial-soft)' : 'var(--bg-subtle)',
              color: s.done ? 'var(--connected)' : s.key === 'review' ? 'var(--partial)' : 'var(--ink-muted)',
            }}>{s.done ? <Icon name="check" size={14} /> : i + 1}</span>
            <div className="col grow" style={{ gap: 6, minWidth: 0 }}>
              <span style={{ fontWeight: 500, color: s.done ? 'var(--ink-muted)' : undefined }}>
                {s.title}<span className="sr-only">{s.done ? ' (done)' : ' (to do)'}</span>
              </span>
              {!s.done && <>
                <span className="muted" style={{ fontSize: 14, lineHeight: '22px' }}>{s.detail}</span>
                {s.notes?.map((n) => <span key={n} style={{ fontSize: 14, lineHeight: '22px', color: 'var(--partial)' }}>{n}</span>)}
                {s.key === 'review' && !!me.user.flags?.length && (
                  <details style={{ fontSize: 13 }}>
                    <summary className="muted" style={{ cursor: 'pointer' }}>What was flagged ({me.user.flags.length})</summary>
                    <ul className="cap" style={{ margin: '6px 0 0', paddingLeft: 18 }}>{me.user.flags.map((f, j) => <li key={j}>{f.detail}</li>)}</ul>
                  </details>
                )}
                {s.cmd && (
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <code style={{ font: '400 13px/20px var(--mono)', background: 'var(--bg-subtle)', padding: '6px 10px', borderRadius: 6, overflowWrap: 'anywhere' }}>
                      {s.cmd}{s.key === 'verify' && ' claude|codex|cursor'}
                    </code>
                    {s.key !== 'verify' && <CopyButton text={s.cmd} />}
                  </div>
                )}
                {s.href && <Link className="btn btn-secondary btn-sm" href={s.href} style={{ alignSelf: 'flex-start' }}>{s.link}</Link>}
                {s.key === 'review' && <a className="btn btn-secondary btn-sm" href={review} style={{ alignSelf: 'flex-start' }}>{s.link}</a>}
              </>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
