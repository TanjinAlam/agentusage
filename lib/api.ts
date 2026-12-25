import type { CodeSum, ModelRow, Period, Provider } from './data';
import type { Usage } from './usage-value';

export type Verification = { plan: string | null; emailMatches: boolean | null; verifiedAt: string; note?: string };
export type Flag = { rule: string; date: string; detail: string; at: string };
export type User = {
  id: string; email: string; displayName: string; country: string | null; isPublic: boolean; deletedUsageAt?: string;
  verified: Partial<Record<'claude' | 'codex' | 'cursor', Verification>>; flags?: Flag[];
  handle: string | null; profession: string; goal: string | null; headline: string; about: string; location: string; links: string[]; communityBanned: boolean;
};
export type Device = { id: string; name: string; version: string; pairedAt: string; lastSync: string | null; revoked: boolean };
export type MeResponse = { user: User; unread: number; devices: Device[]; hasUsage: boolean; needsOnboarding: boolean; status: 'ranked' | 'new' | 'review'; rankableFrom: string | null };
export type PeriodStats = { total: number; rankGlobal: number | null; rankCountry: number | null; activeDays: number; firstDate: string | null; models: [string, number][]; usage: Usage[] };
export type Stats = { month: PeriodStats; all: PeriodStats; daily: { date: string; tokens: number }[]; coverage: { provider: Provider; since: string }[]; monthLabel: string; evidence: { livePct: number; evidencePct: number }; byModel: Record<Period, ModelRow[]>; code: Record<Period, CodeSum> };

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch('/api' + path, {
    method, credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Request failed (${res.status})`), { status: res.status });
  return data as T;
}
