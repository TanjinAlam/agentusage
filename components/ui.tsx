// Small shared pieces usable from server and client components alike (no hooks, no 'use client').
import Link from 'next/link';
import type { PublicUser } from '@/lib/community-api';
import { isProfession, PROFESSIONS } from '@/lib/professions';

export function Avatar({ user, size = 36, link = false }: { user: Pick<PublicUser, 'initials' | 'color' | 'handle' | 'displayName'>; size?: number; link?: boolean }) {
  const style = { width: size, height: size, background: user.color, fontSize: Math.round(size * 0.36) };
  if (link && user.handle) return <Link href={`/u/${user.handle}`} className="av" style={style} aria-label={user.displayName}>{user.initials}</Link>;
  return <span className="av" style={style} aria-hidden="true">{user.initials}</span>;
}

const paths = {
  pencil: <path d="M10.5 2.5l3 3L6 13H3v-3z" />,
  bell: <><path d="M4 6.5a4 4 0 0 1 8 0c0 3.2 1.2 4.4 1.2 4.4H2.8S4 9.7 4 6.5z" /><path d="M6.8 13.2a1.3 1.3 0 0 0 2.4 0" /></>,
  up: <path d="M8 3l5 6H9.5v4h-3V9H3z" />,
  comment: <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />,
  share: <><path d="M8 2.5v8" /><path d="M5 5.5l3-3 3 3" /><path d="M3 9v4.5h10V9" /></>,
  flag: <><path d="M3.5 14V2.5" /><path d="M3.5 3h8l-1.5 3 1.5 3h-8" /></>,
  check: <path d="M3 8.5l3 3 7-7" />,
  plus: <><path d="M8 3v10" /><path d="M3 8h10" /></>,
  arrow: <><path d="M3 8h10" /><path d="M9 4l4 4-4 4" /></>,
  back: <><path d="M13 8H3" /><path d="M7 4L3 8l4 4" /></>,
  image: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2.5 11l3.5-3.5 3 3 2-2 2.5 2.5" /></>,
  external: <><path d="M9 3h4v4" /><path d="M13 3L7.5 8.5" /><path d="M11 9.5V13H3V5h3.5" /></>,
  search: <><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></>,
  close: <><path d="M4 4l8 8" /><path d="M12 4l-8 8" /></>,
  code: <><path d="M6 4L2 8l4 4" /><path d="M10 4l4 4-4 4" /></>,
};
export type IconName = keyof typeof paths;

export function Icon({ name, size = 16, filled = false }: { name: IconName; size?: number; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

/** A profession's icon (lib/professions.ts), with its name as the accessible label and tooltip. Nothing for '' or an unknown key. */
export function ProfessionIcon({ profession, size = 16 }: { profession: string; size?: number }) {
  if (!isProfession(profession)) return null;
  const p = PROFESSIONS[profession];
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={p.label} style={{ flex: '0 0 auto' }}>
      <title>{p.label}</title><path d={p.icon} />
    </svg>
  );
}

export function Tags({ tags, link = true }: { tags: string[]; link?: boolean }) {
  if (!tags.length) return null;
  return (
    <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      {tags.map((t) => link
        ? <Link key={t} className="tag" href={`/community?tag=${encodeURIComponent(t)}`}>{t}</Link>
        : <span key={t} className="tag">{t}</span>)}
    </span>
  );
}
