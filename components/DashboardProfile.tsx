'use client';
import { useEffect, useState } from 'react';
import { api, type MeResponse } from '@/lib/api';
import { HANDLE_RULES, handleProblem, normalizeHandle } from '@/lib/community';
import { ProfessionPicker } from './ProfessionPicker';
import { useMe } from './Shell';

type Check = { handle: string; available: boolean; problem: string | null; suggestions: string[] };
const four = (links: string[]) => [...links, '', '', '', ''].slice(0, 4);

/** Handle, then the public profile fields. Projects are managed below this by ProjectsManager. */
export function ProfileForm() {
  return (
    <>
      <HandleCard />
      <VisibilityCard />
      <DetailsForm />
    </>
  );
}

/** Public usage on by default; turning it off hides you from the leaderboard and your profile's Usage tab. Same switch as Privacy. */
function VisibilityCard() {
  const { me, setMe } = useMe();
  const on = me!.user.isPublic;
  const [error, setError] = useState('');
  const toggle = () => api<MeResponse>('/me', 'PATCH', { isPublic: !on }).then((m) => { setMe(m); setError(''); }).catch((e) => setError(e.message));
  return (
    <section className="card col" aria-labelledby="vis-h" style={{ padding: 24, gap: 10 }}>
      <h2 id="vis-h" className="h-card" style={{ margin: 0 }}>Profile visibility</h2>
      <label style={{ display: 'flex', gap: 12, alignItems: 'flex-start', cursor: 'pointer' }}>
        <input type="checkbox" className="check" checked={on} onChange={toggle} style={{ flex: 'none', marginTop: 2 }} />
        <span className="col" style={{ gap: 4 }}>
          <span style={{ fontWeight: 500, fontSize: 15 }}>Show my usage publicly</span>
          <span className="muted" style={{ fontSize: 14, lineHeight: '20px' }}>
            {on ? 'On: you appear on the leaderboard and anyone can open your Usage tab.' : 'Off: you are hidden from the leaderboard and visitors see your profile without usage.'}
          </span>
        </span>
      </label>
      {error && <p role="alert" className="err">{error}</p>}
    </section>
  );
}

function HandleCard() {
  const { me, refresh } = useMe();
  const current = me!.user.handle!;
  const host = location.host;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(current);
  const [check, setCheck] = useState<Check | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const h = normalizeHandle(value);
  const same = h === current;
  const problem = same ? null : handleProblem(h);

  useEffect(() => {
    setCheck(null);
    if (!editing || same || problem) return;
    let live = true;
    const t = setTimeout(() => {
      api<Check>(`/handles/${encodeURIComponent(h)}`).then((c) => live && setCheck(c)).catch((e) => live && setError(e.message));
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [h, editing, same, problem]);

  const claim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!check?.available) return;
    setSaving(true); setError('');
    try {
      const r = await api<{ handle: string }>('/me/handle', 'POST', { handle: h });
      await refresh();
      setEditing(false);
      setMsg(`Your profile is now at ${host}/u/${r.handle}.`);
    } catch (err) { setError((err as Error).message); }
    setSaving(false);
  };

  const status = same ? <span className="muted">That's your current name.</span>
    : problem ? <span className="err">{problem}</span>
    : !check ? <span className="muted">Checking…</span>
    : check.available ? <span className="ok">{h} is available</span>
    : <span className="err">{check.problem ?? `${h} is taken.`}</span>;

  return (
    <section className="card col" aria-labelledby="handle-h" style={{ padding: 24, gap: 12 }}>
      <h2 id="handle-h" className="h-card">Your name</h2>
      <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
        <a className="mono" href={`/u/${current}`} style={{ fontSize: 15, overflowWrap: 'anywhere' }}>{host}/u/{current}</a>
        {!editing && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setValue(current); setMsg(''); setError(''); setEditing(true); }}>Change</button>}
      </div>
      <div role="status">{msg && <span className="ok">{msg}</span>}</div>
      {editing && (
        <form onSubmit={claim} className="col" style={{ gap: 10, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <label className="field" style={{ maxWidth: 420 }}>
            <span className="field-label">New name</span>
            <input className="input mono" value={value} onChange={(e) => setValue(e.target.value)} maxLength={31} autoFocus
              autoCapitalize="none" autoComplete="off" spellCheck={false} aria-describedby="handle-status handle-rules" />
          </label>
          <span id="handle-rules" className="cap">{HANDLE_RULES}</span>
          <div id="handle-status" aria-live="polite" style={{ fontSize: 14 }}>{status}</div>
          {!!check?.suggestions.length && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="cap">Try:</span>
              {check.suggestions.map((s) => <button key={s} type="button" className="chip mono" onClick={() => setValue(s)}>{s}</button>)}
            </div>
          )}
          <p className="cap" style={{ color: 'var(--partial)', fontSize: 13, lineHeight: '19px' }}>
            Old links to {host}/u/{current} stop working, and someone else can claim that name.
          </p>
          <div className="row" style={{ gap: 8 }}>
            <button type="submit" className="btn btn-primary btn-sm" disabled={!check?.available || saving}>{saving ? 'Saving…' : 'Use this name'}</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(false)}>Cancel</button>
          </div>
          {error && <p role="alert" className="err">{error}</p>}
        </form>
      )}
    </section>
  );
}

function DetailsForm() {
  const { me, setMe } = useMe();
  const u = me!.user;
  const [f, setF] = useState(() => ({ displayName: u.displayName, profession: u.profession, headline: u.headline, about: u.about, location: u.location, links: four(u.links) }));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const set = (k: 'displayName' | 'headline' | 'about' | 'location') => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { setMsg(''); setF({ ...f, [k]: e.target.value }); };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true); setMsg(''); setError('');
    try {
      const m = await api<MeResponse>('/me', 'PATCH', { ...f, links: f.links.map((l) => l.trim()).filter(Boolean) });
      setMe(m);
      setF((x) => ({ ...x, links: four(m.user.links) })); // shows the links as saved, with https://
      setMsg('Saved');
    } catch (err) { setError((err as Error).message); }
    setSaving(false);
  };

  return (
    <form onSubmit={save} className="card col" aria-labelledby="details-h" style={{ padding: 24, gap: 18 }}>
      <h2 id="details-h" className="h-card">Profile</h2>
      <div className="field">
        <label htmlFor="pf-name" className="field-label">Display name</label>
        <input id="pf-name" className="input full" value={f.displayName} onChange={set('displayName')} maxLength={40} required autoComplete="name" />
      </div>
      <div className="field">
        <label htmlFor="pf-profession" className="field-label">Profession <span style={{ fontWeight: 400 }}>· optional</span></label>
        <ProfessionPicker id="pf-profession" value={f.profession} onChange={(k) => { setMsg(''); setF({ ...f, profession: k }); }} describedBy="pf-profession-hint" />
        <span id="pf-profession-hint" className="cap">Shown as an icon next to your name on the leaderboard.</span>
      </div>
      <div className="field">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
          <label htmlFor="pf-headline" className="field-label">Headline</label>
          <span className="cap mono">{f.headline.length}/90</span>
        </div>
        <input id="pf-headline" className="input full" value={f.headline} onChange={set('headline')} maxLength={90} placeholder="What you build, in one line" />
      </div>
      <div className="field">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
          <label htmlFor="pf-about" className="field-label">About</label>
          <span className="cap mono">{f.about.length}/600</span>
        </div>
        <textarea id="pf-about" className="textarea" rows={5} value={f.about} onChange={set('about')} maxLength={600} />
      </div>
      <div className="field">
        <label htmlFor="pf-location" className="field-label">Location</label>
        <input id="pf-location" className="input full" value={f.location} onChange={set('location')} maxLength={60} placeholder="City, country" />
      </div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="field-label" style={{ padding: 0, marginBottom: 6 }}>Links, up to 4</legend>
        {f.links.map((l, i) => (
          <input key={i} className="input full" value={l} inputMode="url" autoCapitalize="none" spellCheck={false} aria-label={`Link ${i + 1}`}
            placeholder={i === 0 ? 'github.com/you' : ''} onChange={(e) => { setMsg(''); setF({ ...f, links: f.links.map((x, j) => (j === i ? e.target.value : x)) }); }} />
        ))}
      </fieldset>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</button>
        <span role="status">{msg && <span className="ok">{msg}</span>}</span>
      </div>
      {error && <p role="alert" className="err">{error}</p>}
    </form>
  );
}
