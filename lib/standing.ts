// What a signed-in user still has to do to be ranked properly. Pure, so the dashboard and tests share it.
import type { MeResponse } from './api';
import type { FlagRule } from './trust';

export type Step = { key: string; done: boolean; title: string; detail: string; cmd?: string; href?: string; link?: string; notes?: string[] };

/** What a flagged user can do about each rule. */
export const FLAG_HELP: Record<FlagRule, string> = {
  'history-rewrite': 'An older day grew a lot after it was first synced. Importing old logs or restoring a backup can do this. If that is what happened, ask for a review.',
  'shared-logs': 'Some days contain requests another account already reported. This happens when two accounts sign in on one machine or log folders are copied. Run logout on the other account, then ask for a review.',
  'daily-cap': 'One day is far above what a single developer usually reaches. If it is real (for example many agents in parallel), verifying your provider account makes the review quick.',
  'request-rate': 'One day has far more requests than usual. If it is real, verifying your provider account makes the review quick.',
  'modified-client': "Your companion's files don't match the version published on npm. Reinstall it with the command in step 2, then ask for a review.",
  'usage-ratio': "Your reported Claude tokens are far above what your plan's weekly limit suggests. Make sure only your own logs are synced, then ask for a review.",
};

const EVIDENCE_FROM = [0, 5]; // first companion version that sends request-level evidence (needed for live tracking)
const isBefore = (v: string, [x, y]: number[]) => { const [a = 0, b = 0] = v.split('.').map(Number); return a < x || (a === x && b < y); };
const isOld = (v: string) => isBefore(v, EVIDENCE_FROM);
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export function getRankedSteps(me: MeResponse, pkg: string, now = Date.now()): Step[] {
  const { user, devices, hasUsage, status, rankableFrom } = me;
  const active = devices.filter((d) => !d.revoked);
  const last = active.map((d) => d.lastSync).filter((s): s is string => !!s).sort().at(-1);
  const stale = !last || now - Date.parse(last) > 864e5;
  const old = active.filter((d) => isOld(d.version));
  const steps: Step[] = [
    { key: 'connect', done: hasUsage, title: 'Connect the companion', detail: 'It reads your local agent logs and uploads token counts only, never prompts or code.', href: '/connect', link: 'Connect' },
    {
      key: 'sync', done: hasUsage && !stale && !old.length, title: 'Keep auto-sync on and up to date', cmd: `npx ${pkg}@latest autosync on`,
      detail: old.length ? `${old.map((d) => d.name).join(', ')} ${old.length > 1 ? 'run' : 'runs'} an old companion that can't prove its numbers, so new usage shows as Self-reported.`
        : hasUsage && stale ? 'Nothing synced in the last 24 hours.'
        : 'Days synced within 36 hours of ending count as live-tracked instead of self-reported.',
    },
    ...(hasUsage ? [{
      key: 'code', done: active.length > 0 && active.every((d) => !isBefore(d.version, [0, 8])), title: 'Update to show your code', cmd: `npx ${pkg}@latest autosync on`,
      detail: 'Companion 0.8 adds lines committed and the share your agents wrote to your profile and the Code leaderboard. Daily counts only, never code.',
    }] : []),
    { key: 'public', done: user.isPublic, title: 'Show your usage publicly', detail: 'Private usage never appears on the leaderboard.', href: '/dashboard/privacy', link: 'Privacy settings' },
    { key: 'verify', done: Object.keys(user.verified ?? {}).length > 0, title: 'Verify your Claude, ChatGPT or Cursor account', detail: 'Adds a Verified badge and skips the first-week wait. Pick the one you use.', cmd: `npx ${pkg} verify` },
  ];
  if (status === 'new' && rankableFrom) steps.push({ key: 'wait', done: false, title: `Join the ranking on ${day(rankableFrom)}`, detail: 'New accounts are ranked after their first week, or right away once verified.' });
  if (status === 'review') {
    const rules = [...new Set(user.flags?.map((f) => f.rule))];
    steps.unshift({ // the blocker, so it comes first
      key: 'review', done: false, title: 'Clear the review', detail: "Your account was flagged, so it isn't ranked until we check it.",
      notes: rules.map((r) => FLAG_HELP[r as FlagRule]).filter(Boolean), link: 'Ask for a review',
    });
  }
  return steps;
}

/** The dashboard badge: where the user stands on the board right now. */
export function standingBadge(me: MeResponse): [string, 'b-neutral' | 'b-partial' | 'b-connected'] {
  if (!me.hasUsage) return ['Not on the board', 'b-neutral'];
  if (!me.user.isPublic) return ['Private', 'b-neutral'];
  if (me.status === 'review') return ['Under review', 'b-partial'];
  if (me.status === 'new') return [me.rankableFrom ? `Joins ${day(me.rankableFrom)}` : 'New account', 'b-neutral'];
  return ['On the board', 'b-connected'];
}
