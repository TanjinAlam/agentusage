// The Agent Usage API, served by app/api/[...path]/route.ts. Auth (/api/auth/*) is Better Auth's own route.
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { AnyBulkWriteOperation } from 'mongodb';
import {
  ago, board, codeSum, COUNTRY, isoDay, modelFamily, modelRows, periodRange, PROVIDERS, sampleDevs, validCodeDay, CODE_DAY_CAP, VERIFIERS, WATER_MIN,
  type CodeSum, type Dev, type Filters, type ModelRow, type Period, type Verifier,
} from './data.ts';
import { checkUpload, LIMITS, readEvidence, usageRatioOutlier, verifyClaude, verifyCodex, verifyCursor, VerifyError, type Flag, type Incoming, type Verification } from './trust.ts';
import { claims, cliLogins, codeDays, devices, ensureIndexes, fingerprints, notifications, profiles, records, type Profile, type UsageRecord } from './db.ts';
import { checkClient, PACKAGE, versionLess } from './client-integrity.ts';
import { body, fail, HttpError, json, requireAdmin, requireProfile, sessionProfile, sha, type Route } from './http.ts';
import { communityRoutes, ensureHandle } from './community-api.ts';
import { rankingRoutes } from './rankings-api.ts';
import { toolkitRoutes } from './toolkit-api.ts';
import { GOALS } from './community.ts';
import { isProfession } from './professions.ts';
import { safeUrl } from './richtext.ts';
import { usageOf, WATER_WEIGHTS as WW } from './usage-value.ts';

/** Demo developers so a fresh board isn't empty: on in development, off in production unless SAMPLE_DATA=1. */
const SAMPLE = process.env.SAMPLE_DATA ? process.env.SAMPLE_DATA === '1' : process.env.NODE_ENV !== 'production';

async function requireDevice(req: Request) {
  const t = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  const d = t && await devices.findOne({ tokenHash: sha(t), revoked: false });
  return d || fail(401, 'This device is signed out — run `npx agentusage-cli login` again');
}
function profileFields(b: any) {
  const out: Partial<Profile> = {};
  if (b.displayName !== undefined) {
    const n = String(b.displayName).trim();
    if (n.length < 1 || n.length > 40) fail(400, 'Display name must be 1–40 characters');
    out.displayName = n;
  }
  if (b.country !== undefined) { if (!COUNTRY[b.country]) fail(400, 'Unknown country'); out.country = b.country; }
  if (b.isPublic !== undefined) out.isPublic = !!b.isPublic;
  if (b.profession !== undefined) { if (b.profession !== '' && !isProfession(b.profession)) fail(400, 'Unknown profession'); out.profession = b.profession; }
  const text = (k: 'headline' | 'about' | 'location', max: number) => {
    if (b[k] === undefined) return;
    const v = String(b[k]).trim();
    if (v.length > max) fail(400, `Keep the ${k} under ${max} characters`);
    out[k] = v;
  };
  text('headline', 90); text('about', 600); text('location', 60);
  if (b.goal !== undefined) { if (!(b.goal in GOALS)) fail(400, 'Unknown goal'); out.goal = b.goal; }
  if (b.links !== undefined) {
    if (!Array.isArray(b.links) || b.links.length > 4) fail(400, 'Add up to 4 links');
    out.links = b.links.map((l: unknown) => String(l).trim()).filter(Boolean).map((l: string) => {
      const u = safeUrl(/^https?:\/\//.test(l) ? l : `https://${l}`);
      if (!u || u.length > 200 || u.startsWith('mailto:')) fail(400, `Not a web link: ${l}`);
      return u!;
    });
  }
  return out;
}

// ---- standing, leaderboard, stats ----

type DeviceSummary = { firstPair: Date | null; lastSync: Date | null };
async function deviceSummaries(userIds: string[]) {
  const rows = await devices.aggregate<{ _id: string } & DeviceSummary>([
    { $match: { userId: { $in: userIds } } },
    { $group: { _id: '$userId', firstPair: { $min: '$pairedAt' }, lastSync: { $max: '$lastSync' } } },
  ]).toArray();
  return new Map(rows.map((r) => [r._id, r]));
}

const verifiedOf = (p: Profile) => Object.keys(p.verified ?? {}) as Verifier[];

/** ranked → on the board; new → waiting out probation (skipped once any account is verified); review → flagged. */
function standing(p: Profile, firstPair: Date | null) {
  if (p.flags?.length) return { status: 'review' as const, rankableFrom: null };
  const rankableFrom = new Date((firstPair ?? p.createdAt).getTime() + LIMITS.probationDays * 864e5);
  if (!verifiedOf(p).length && Date.now() < rankableFrom.getTime()) return { status: 'new' as const, rankableFrom: rankableFrom.toISOString() };
  return { status: 'ranked' as const, rankableFrom: null };
}

const dateMatch = (p: Period) => { const { from, to } = periodRange(p); return from ? { $gte: from, $lte: to } : { $lte: to }; };

/** Leaderboard entrants with a given standing. `includeId` adds that profile regardless (for its own rank). */
async function devsFor(p: Period, status: 'ranked' | 'new' | 'review' = 'ranked', includeId?: string, liveOnly = false): Promise<Dev[]> {
  // ponytail: aggregates raw daily records per request; add a pre-rolled summary collection once this gets slow.
  // Provider-verified records (Cursor's API) count as live: they never came from local logs.
  const sums = await records.aggregate<{ _id: { u: string; k: string; m: string }; t: number; l: number; w: number }>([
    { $match: { date: dateMatch(p), ...(liveOnly ? { $or: [{ live: true }, { verified: true }] } : {}) } },
    { $group: {
      // Per model, so each row can show its top model; folded back into provider|family below.
      _id: { u: '$userId', k: { $concat: ['$provider', '|', '$family'] }, m: '$model' }, t: { $sum: '$total' },
      l: { $sum: { $cond: [{ $or: [{ $eq: ['$live', true] }, { $eq: ['$verified', true] }] }, '$total', 0] } },
      // Output-equivalent tokens for the water board. `input` includes cache writes, so writes add only their extra weight.
      w: { $sum: { $add: [
        { $multiply: ['$output', WW.output] }, { $multiply: ['$input', WW.input] }, { $multiply: ['$cached', WW.cacheRead] },
        { $multiply: [{ $ifNull: ['$cacheWrite', 0] }, WW.cacheWrite - WW.input] },
      ] } },
    } },
  ]).toArray();
  const usage = new Map<string, Record<string, number>>();
  const live = new Map<string, { t: number; l: number }>();
  const water = new Map<string, Record<string, number>>();
  const models = new Map<string, Record<string, number>>();
  const add = (map: Map<string, Record<string, number>>, u: string, k: string, v: number) => {
    const o = map.get(u) ?? map.set(u, {}).get(u)!;
    o[k] = (o[k] ?? 0) + v;
  };
  for (const s of sums) {
    add(usage, s._id.u, s._id.k, s.t);
    add(water, s._id.u, s._id.k, s.w);
    add(models, s._id.u, `${s._id.k}|${s._id.m}`, s.t);
    const x = live.get(s._id.u) ?? { t: 0, l: 0 };
    x.t += s.t; x.l += s.l; live.set(s._id.u, x);
  }
  const ids = [...new Set([...usage.keys(), ...(includeId ? [includeId] : [])])];
  const [people, devs, lines] = await Promise.all([
    profiles.find({ _id: { $in: ids } }).toArray(), deviceSummaries(ids),
    codeDays.aggregate<{ _id: string; ai: number; committed: number; shipped: number }>([
      { $match: { userId: { $in: ids }, date: dateMatch(p) } },
      // Per person and day across devices; a day is live when it first arrived within the live window after it ended.
      { $group: {
        _id: { u: '$userId', d: '$date' }, ai: { $sum: '$ai' }, committed: { $sum: '$committed' },
        live: { $max: { $cond: [{ $and: [
          { $gt: ['$firstSeenAt', null] },
          { $lte: ['$firstSeenAt', { $add: [{ $dateFromString: { dateString: '$date' } }, (24 + LIMITS.liveWindowHours) * 3600e3] }] },
        ] }, 1, 0] } },
      } },
      { $group: {
        _id: '$_id.u', ai: { $sum: '$ai' }, committed: { $sum: '$committed' },
        shipped: { $sum: { $multiply: ['$live', { $min: ['$ai', '$committed', CODE_DAY_CAP] }] } },
      } },
    ]).toArray(),
  ]);
  const code = new Map(lines.map(({ _id, ...c }) => [_id, c]));
  const real = people
    .filter((u) => u._id === includeId || (u.isPublic && u.country && standing(u, devs.get(u._id)?.firstPair ?? null).status === status))
    .map((u) => ({
      id: u._id, name: u.displayName, handle: u.handle, country: u.country ?? '', profession: u.profession, sync: ago(devs.get(u._id)?.lastSync?.toISOString()),
      u: usage.get(u._id) ?? {}, w: water.get(u._id) ?? {}, m: models.get(u._id) ?? {}, c: code.get(u._id), verified: verifiedOf(u),
      livePct: live.get(u._id)?.t ? Math.round((live.get(u._id)!.l / live.get(u._id)!.t) * 100) : 0,
    }));
  return SAMPLE && status === 'ranked' ? [...real, ...sampleDevs(p)] : real;
}

async function periodStats(u: Profile, p: 'month' | 'all', mine: UsageRecord[]) {
  const { from, to } = periodRange(p);
  const recs = mine.filter((r) => r.date >= from && r.date <= to);
  const models: Record<string, number> = {};
  for (const r of recs) models[r.model] = (models[r.model] ?? 0) + r.total;
  const all: Filters = { period: p, country: '', provider: '', model: '' };
  const devs = await devsFor(p, 'ranked', u._id);
  const days = [...new Set(recs.map((r) => r.date))].sort();
  return {
    total: recs.reduce((a, r) => a + r.total, 0),
    rankGlobal: board(all, devs, u._id).find((r) => r.isMe)?.rank ?? null,
    rankCountry: u.country ? board({ ...all, country: u.country }, devs, u._id).find((r) => r.isMe)?.rank ?? null : null,
    activeDays: days.length, firstDate: days[0] ?? null,
    models: Object.entries(models).sort((a, b) => b[1] - a[1]),
    usage: usageOf(recs),
  };
}

export async function stats(u: Profile) {
  const mine = await records.find({ userId: u._id }).toArray();
  const today = isoDay(new Date());
  const daily: { date: string; tokens: number }[] = [];
  for (let d = new Date(today.slice(0, 8) + '01T00:00:00Z'); isoDay(d) <= today; d = new Date(d.getTime() + 864e5)) daily.push({ date: isoDay(d), tokens: 0 });
  for (const r of mine) { const x = daily.find((d) => d.date === r.date); if (x) x.tokens += r.total; }
  const coverage = PROVIDERS.map((p) => ({ provider: p, since: mine.filter((r) => r.provider === p).map((r) => r.date).sort()[0] ?? null })).filter((c) => c.since);
  const [month, all] = await Promise.all([periodStats(u, 'month', mine), periodStats(u, 'all', mine)]);
  const sumWhere = (f: (r: UsageRecord) => boolean) => mine.filter(f).reduce((a, r) => a + r.total, 0);
  const evidence = {
    livePct: all.total ? Math.round((sumWhere((r) => !!(r.live || r.verified)) / all.total) * 100) : 0,
    evidencePct: all.total ? Math.round((sumWhere((r) => r.digest !== undefined || !!r.verified) / all.total) * 100) : 0,
  };
  const byModel = Object.fromEntries((['day', 'week', 'month', 'all'] as const).map((p) => {
    const { from, to } = periodRange(p);
    return [p, modelRows(mine, from, to)];
  })) as Record<Period, ModelRow[]>;
  const lines = await codeDays.find({ userId: u._id }).toArray();
  const code = Object.fromEntries((['day', 'week', 'month', 'all'] as const).map((p) => {
    const { from, to } = periodRange(p);
    return [p, codeSum(lines, from, to)];
  })) as Record<Period, CodeSum>;
  return { month, all, daily, coverage, monthLabel: periodRange('month').label, evidence, byModel, code };
}

async function me(u: Profile) {
  const devs = await devices.find({ userId: u._id }).sort({ pairedAt: 1 }).toArray();
  const firstPair = devs[0]?.pairedAt ?? null;
  const verified = Object.fromEntries(Object.entries(u.verified ?? {}).map(([k, v]) => [k, { ...v, account: undefined }]));
  return {
    user: {
      id: u._id, email: u.email, displayName: u.displayName, country: u.country, isPublic: u.isPublic, deletedUsageAt: u.deletedUsageAt, verified, flags: u.flags,
      handle: u.handle ?? null, profession: u.profession ?? '', goal: u.goal ?? null, headline: u.headline ?? '', about: u.about ?? '', location: u.location ?? '', links: u.links ?? [],
      communityBanned: !!u.communityBanned,
    },
    unread: await notifications.countDocuments({ recipientId: u._id, readAt: { $exists: false } }),
    devices: devs.map((d) => ({ id: d._id, name: d.name, version: d.version, pairedAt: d.pairedAt, lastSync: d.lastSync, revoked: d.revoked })),
    hasUsage: (await records.countDocuments({ userId: u._id }, { limit: 1 })) > 0,
    needsOnboarding: !u.country || !u.displayName || !u.handle,
    ...standing(u, firstPair),
  };
}

const RECORD_KEYS = ['input_tokens', 'cached_input_tokens', 'output_tokens'] as const;
function validRecord(r: any) {
  // Cursor keeps no local token logs; its usage is only accepted from Cursor's API via /api/verify/cursor.
  return r && PROVIDERS.includes(r.provider) && r.provider !== 'cursor' && typeof r.model === 'string' && /^[\w.:\-/@+]{1,100}$/.test(r.model) &&
    /^\d{4}-\d{2}-\d{2}$/.test(r.date) && /^[0-9a-f]{32}$/.test(r.event_id) &&
    RECORD_KEYS.every((k) => Number.isSafeInteger(r[k]) && r[k] >= 0 && r[k] < 1e13) &&
    // CLI 0.7+: the part of input_tokens written to the prompt cache.
    (r.cache_write_tokens === undefined || (Number.isSafeInteger(r.cache_write_tokens) && r.cache_write_tokens >= 0 && r.cache_write_tokens <= r.input_tokens)) &&
    // Evidence (CLI 0.5+) is optional, but must be well-formed when present.
    (r.digest === undefined || readEvidence(r) !== undefined) &&
    (r.ids === undefined || (Array.isArray(r.ids) && r.ids.length <= 20 && r.ids.every((x: unknown) => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x))));
}

const flagDetails = (u: Profile, list: Omit<Flag, 'at'>[]) =>
  list.filter((f) => !u.flags?.some((x) => x.rule === f.rule && x.date === f.date)).map((f) => ({ ...f, at: new Date().toISOString() }));

// ---- routes ----

const routes: Route[] = [
  ...communityRoutes,
  ...rankingRoutes,
  ...toolkitRoutes,
  ['GET', /^\/api\/me$/, async (req) => { const u = await sessionProfile(req); return json(u ? await me(u) : { user: null }); }],
  ['PATCH', /^\/api\/me$/, async (req) => {
    const u = await requireProfile(req);
    const fields = profileFields(await body(req));
    await profiles.updateOne({ _id: u._id }, { $set: fields });
    return json(await me({ ...u, ...fields }));
  }],
  ['GET', /^\/api\/me\/stats$/, async (req) => json(await stats(await requireProfile(req)))],
  ['POST', /^\/api\/me\/delete-usage$/, async (req) => {
    const u = await requireProfile(req);
    await Promise.all([records.deleteMany({ userId: u._id }), codeDays.deleteMany({ userId: u._id })]);
    await devices.updateMany({ userId: u._id }, { $set: { revoked: true } });
    await profiles.updateOne({ _id: u._id }, { $set: { deletedUsageAt: new Date() } });
    return json(await me((await profiles.findOne({ _id: u._id }))!));
  }],
  ['POST', /^\/api\/devices\/([\w-]+)\/disconnect$/, async (req, _u, [id]) => {
    const u = await requireProfile(req);
    const r = await devices.updateOne({ _id: id, userId: u._id }, { $set: { revoked: true } });
    if (!r.matchedCount) fail(404, 'No such device');
    return json(await me(u));
  }],

  // CLI sign-in (device authorization flow): the CLI starts, the person approves in the browser, the CLI polls.
  ['POST', /^\/api\/cli\/start$/, async (req, url) => {
    const b = await body(req);
    const A = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels: codes never spell words
    const pick = () => Array.from({ length: 4 }, () => A[randomInt(A.length)]).join('');
    const deviceCode = randomBytes(32).toString('base64url');
    const userCode = `${pick()}-${pick()}`;
    await cliLogins.insertOne({
      _id: sha(deviceCode), userCode, status: 'pending', expiresAt: new Date(Date.now() + 10 * 6e4),
      deviceName: String(b.deviceName ?? 'Device').slice(0, 60), version: String(b.version ?? '?').slice(0, 20),
    });
    const origin = process.env.BETTER_AUTH_URL ?? url.origin;
    return json({ deviceCode, userCode, verifyUrl: `${origin}/cli?code=${userCode}`, interval: 2, expiresIn: 600 });
  }],
  ['POST', /^\/api\/cli\/poll$/, async (req) => {
    const { deviceCode } = await body(req);
    const login = await cliLogins.findOne({ _id: sha(String(deviceCode ?? '')) });
    if (!login || login.expiresAt < new Date()) return json({ status: 'expired' }, 410);
    if (login.status === 'denied') { await cliLogins.deleteOne({ _id: login._id }); return json({ status: 'denied' }, 403); }
    if (login.status !== 'approved' || !login.userId) return json({ status: 'pending' }, 202);
    // Approved: hand out the device credential exactly once.
    if (!(await cliLogins.deleteOne({ _id: login._id })).deletedCount) return json({ status: 'expired' }, 410);
    const token = randomBytes(32).toString('base64url');
    const deviceId = randomUUID();
    await devices.insertOne({ _id: deviceId, userId: login.userId, name: login.deviceName, version: login.version, tokenHash: sha(token), pairedAt: new Date(), lastSync: null, revoked: false });
    await profiles.updateOne({ _id: login.userId }, { $unset: { deletedUsageAt: '' } });
    const p = await profiles.findOne({ _id: login.userId });
    return json({ status: 'approved', token, deviceId, displayName: p?.displayName ?? '' });
  }],
  ['GET', /^\/api\/cli\/lookup$/, async (req, url) => {
    await requireProfile(req);
    const login = await cliLogins.findOne({ userCode: String(url.searchParams.get('code') ?? '').toUpperCase() });
    if (!login || login.expiresAt < new Date() || login.status !== 'pending') fail(404, 'This sign-in code is invalid or expired — run the login command again');
    return json({ deviceName: login!.deviceName, version: login!.version });
  }],
  ['POST', /^\/api\/cli\/approve$/, async (req) => {
    const u = await requireProfile(req);
    if (!u.country || !u.displayName) fail(409, 'Finish your profile first');
    const b = await body(req);
    if (b.approve !== false && (await devices.countDocuments({ userId: u._id, revoked: false })) >= LIMITS.maxDevices) {
      fail(409, `You already have ${LIMITS.maxDevices} connected devices — disconnect one on your profile first`);
    }
    const r = await cliLogins.updateOne(
      { userCode: String(b.userCode ?? '').toUpperCase(), status: 'pending', expiresAt: { $gt: new Date() } },
      { $set: b.approve === false ? { status: 'denied' } : { status: 'approved', userId: u._id } },
    );
    if (!r.matchedCount) fail(404, 'This sign-in code is invalid or expired — run the login command again');
    return json({ ok: true });
  }],

  ['POST', /^\/api\/unpair$/, async (req) => {
    const d = await requireDevice(req);
    await devices.updateOne({ _id: d._id }, { $set: { revoked: true } });
    return json({ ok: true });
  }],
  ['POST', /^\/api\/ingest$/, async (req) => {
    const d = await requireDevice(req);
    // Tripwire, not protection: catches casual edits to the CLI and enforces a minimum version.
    const client = await checkClient(req.headers.get('x-agentusage-client'));
    const min = process.env.MIN_CLIENT_VERSION;
    if (min && (!client.version || versionLess(client.version, min))) {
      fail(426, `This companion is out of date. Update with: npx ${PACKAGE}@latest autosync on`);
    }
    const { records: incomingRaw, code = [] } = await body(req);
    if (!Array.isArray(incomingRaw) || incomingRaw.length > 20000) fail(400, 'records must be an array of at most 20000');
    // CLI 0.8+: daily line counts. Self-reported like tokens; shown on profiles, not ranked.
    if (!Array.isArray(code) || code.length > 5000 || !code.every((c: unknown) => validCodeDay(c, isoDay(new Date(Date.now() + 864e5))))) {
      fail(400, 'code must be an array of daily line counts');
    }
    if (incomingRaw.some((r: any) => r?.provider === 'cursor')) fail(400, `Cursor usage can only come from Cursor itself — run \`npx ${PACKAGE} verify cursor\``);
    const bad = incomingRaw.findIndex((r: any) => !validRecord(r));
    if (bad >= 0) fail(400, `Record ${bad} is malformed`);

    // event_id is per device+provider+model+day, so a re-sync replaces that day's totals.
    const incoming: Incoming[] = incomingRaw.map((r: any) => ({
      key: `${d._id}:${r.event_id}`, date: r.date as string, total: r.input_tokens + r.cached_input_tokens + r.output_tokens, evidence: readEvidence(r),
    }));
    const keys = incoming.map((r) => r.key);
    const [existingDocs, others] = await Promise.all([
      records.find({ _id: { $in: keys } }, { projection: { total: 1, digest: 1, live: 1 } }).toArray(),
      records.aggregate<{ _id: string; t: number; q: number }>([
        { $match: { userId: d.userId, date: { $in: [...new Set(incoming.map((r) => r.date))] }, _id: { $nin: keys } } },
        { $group: { _id: '$date', t: { $sum: '$total' }, q: { $sum: { $ifNull: ['$requests', 0] } } } },
      ]).toArray(),
    ]);
    const today = isoDay(new Date());
    const { rejected, flags } = checkUpload(
      incoming, new Map(existingDocs.map((r) => [r._id, { total: r.total, digest: r.digest }])),
      new Map(others.map((r) => [r._id, { tokens: r.t, requests: r.q }])), today,
    );
    const reasons = rejected.map((x) => x.reason);
    const skip = new Set(rejected.map((x) => x.index));
    if (client.status === 'modified') {
      flags.push({ rule: 'modified-client', date: today, detail: `companion ${client.version} doesn't match the version published on npm` });
    }

    // Copied logs: request fingerprints already uploaded by someone else, or by another of this user's devices.
    const sampled = incomingRaw.flatMap((r: any, i: number) => (skip.has(i) ? [] : (r.ids ?? []) as string[]));
    const owners = new Map((await fingerprints.find({ _id: { $in: sampled } }).toArray()).map((f) => [f._id, f]));
    const sharedWith = new Set<string>();
    incomingRaw.forEach((r: any, i: number) => {
      if (skip.has(i) || !r.ids?.length) return;
      const hits = (r.ids as string[]).map((x) => owners.get(x)).filter((f) => f !== undefined);
      for (const f of hits) if (f.userId !== d.userId) sharedWith.add(f.date);
      const otherDevice = hits.filter((f) => f.userId === d.userId && f.deviceId !== d._id).length;
      // The same day already came from another of this user's devices (copied logs): count it once.
      if (otherDevice * 2 >= r.ids.length) {
        skip.add(i);
        reasons.push(`${r.date} ${r.model}: already synced from another of your devices`);
      }
    });
    for (const date of sharedWith) {
      flags.push({ rule: 'shared-logs', date, detail: `usage for ${date} contains requests already reported by another account` });
    }
    const newPrints = incomingRaw.flatMap((r: any, i: number) => (skip.has(i) ? [] : ((r.ids ?? []) as string[])
      .filter((x) => !owners.has(x)).map((x) => ({ _id: x, userId: d.userId, deviceId: d._id, provider: r.provider, date: r.date }))));
    if (newPrints.length) await fingerprints.insertMany(newPrints, { ordered: false }).catch(() => {}); // races: first writer wins

    const now = new Date();
    const liveKnown = new Set(existingDocs.filter((x) => x.live !== undefined).map((x) => x._id));
    const ops: AnyBulkWriteOperation<UsageRecord>[] = [];
    incomingRaw.forEach((r: any, i: number) => {
      if (skip.has(i)) return;
      const e = incoming[i].evidence;
      const fields = {
        userId: d.userId, deviceId: d._id, provider: r.provider, model: r.model, family: modelFamily(r.model),
        date: r.date, input: r.input_tokens, cached: r.cached_input_tokens, output: r.output_tokens, total: incoming[i].total,
        ...(r.cache_write_tokens !== undefined ? { cacheWrite: r.cache_write_tokens } : {}),
        ...(e ? { requests: e.requests, maxContext: e.maxContext, maxOutput: e.maxOutput, digest: e.digest } : {}),
      };
      // Live-tracked: first received within LIVE_WINDOW_HOURS after its day ended. Backfilled history isn't.
      const dayEnd = Date.parse(r.date + 'T00:00:00Z') + 864e5;
      const live = !!e && now.getTime() <= dayEnd + LIMITS.liveWindowHours * 3600e3;
      // Days first uploaded by a pre-evidence client get their live status from the first upload with evidence.
      const update = liveKnown.has(incoming[i].key) || !e ? { $set: fields, $setOnInsert: { firstSeenAt: now } } : { $set: { ...fields, live }, $setOnInsert: { firstSeenAt: now } };
      ops.push({ updateOne: { filter: { _id: incoming[i].key }, update, upsert: true } });
    });
    if (ops.length) await records.bulkWrite(ops, { ordered: false });
    if (code.length) {
      // ponytail: per device; the same repo cloned on two synced machines counts its commits twice.
      await codeDays.bulkWrite(code.map((c: any) => ({ updateOne: {
        filter: { _id: `${d._id}:${c.date}` }, upsert: true,
        update: { $set: { userId: d.userId, deviceId: d._id, date: c.date, ai: c.ai_lines, committed: c.commit_lines, commits: c.commits, updatedAt: now }, $min: { firstSeenAt: now } },
      } })), { ordered: false });
    }
    const u = (await profiles.findOne({ _id: d.userId }))!;
    if (!u.handle && ops.length) u.handle = await ensureHandle(u); // CLI-only users still get a profile page
    const fresh = flagDetails(u, flags);
    if (fresh.length) await profiles.updateOne({ _id: u._id }, { $push: { flags: { $each: fresh } } });
    await devices.updateOne({ _id: d._id }, { $set: { lastSync: now, version: client.version ?? String(incomingRaw[0]?.collector_version ?? d.version).slice(0, 20) } });
    const after = { ...u, flags: [...(u.flags ?? []), ...fresh] };
    return json({ accepted: ops.length, rejected: reasons, flags: flags.map((f) => f.detail), status: standing(after, d.pairedAt).status });
  }],

  // Called by `agentusage verify`. The provider credential is used for this request only and never stored or logged.
  ['POST', /^\/api\/verify\/(claude|codex|cursor)$/, async (req, _u, [provider]) => {
    const d = await requireDevice(req);
    const u = (await profiles.findOne({ _id: d.userId }))!;
    const { token } = await body(req);
    if (typeof token !== 'string' || token.length < 20 || token.length > 8000) fail(400, 'Missing token');
    let v!: Verification;
    let cursorEvents: Awaited<ReturnType<typeof verifyCursor>>['events'] | null = null;
    try {
      if (provider === 'codex') v = await verifyCodex(token, u.email);
      else if (provider === 'claude') v = await verifyClaude(token, u.email);
      else ({ verification: v, events: cursorEvents } = await verifyCursor(token, u.email));
    } catch (e) {
      if (e instanceof VerifyError) fail(422, e.message);
      console.error(`verify ${provider} failed:`, (e as Error).message);
      fail(502, `Could not reach ${VERIFIERS[provider as Verifier]} to verify — try again`);
    }
    await claims.updateOne({ _id: v.account }, { $setOnInsert: { userId: u._id } }, { upsert: true });
    const claim = await claims.findOne({ _id: v.account });
    if (claim?.userId !== u._id) fail(409, `This ${VERIFIERS[provider as Verifier]} account already verifies another profile`);
    if (provider === 'claude' && v.weeklyPct) {
      // Cross-check: reported Claude tokens over the past week vs. the share of the weekly limit Anthropic says was used.
      const since = isoDay(new Date(Date.now() - 6 * 864e5));
      const week = await records.aggregate<{ t: number }>([
        { $match: { userId: u._id, provider: 'claude', date: { $gte: since } } }, { $group: { _id: null, t: { $sum: '$total' } } },
      ]).toArray();
      v.claudeTokens7d = week[0]?.t ?? 0;
      v.tokensPerPct = Math.round(v.claudeTokens7d / v.weeklyPct);
      const peers = await profiles.find(
        { _id: { $ne: u._id }, 'verified.claude.plan': v.plan, 'verified.claude.tokensPerPct': { $gt: 0 } }, { projection: { 'verified.claude.tokensPerPct': 1 } },
      ).toArray();
      const outlier = usageRatioOutlier(v.tokensPerPct, peers.map((p) => p.verified!.claude!.tokensPerPct!));
      if (outlier) {
        const fresh = flagDetails(u, [{ rule: 'usage-ratio', date: isoDay(new Date()), detail: outlier }]);
        if (fresh.length) await profiles.updateOne({ _id: u._id }, { $push: { flags: { $each: fresh } } });
      }
    }
    await profiles.updateOne({ _id: u._id }, { $set: { [`verified.${provider}`]: v } });
    if (cursorEvents) {
      const agg = new Map<string, UsageRecord>();
      for (const e of cursorEvents) {
        const k = `cursor:${u._id}:${e.model}:${e.date}`;
        const r = agg.get(k) ?? { _id: k, userId: u._id, deviceId: 'cursor-api', provider: 'cursor' as const, model: e.model, family: modelFamily(e.model), date: e.date, input: 0, cached: 0, output: 0, total: 0, verified: true };
        r.input += e.input; r.cached += e.cached; r.output += e.output; r.total += e.input + e.cached + e.output;
        agg.set(k, r);
      }
      await records.deleteMany({ userId: u._id, provider: 'cursor' });
      if (agg.size) await records.insertMany([...agg.values()]);
    }
    const { account: _drop, ...shown } = v;
    const after = { ...u, verified: { ...u.verified, [provider]: v } };
    return json({ provider, ...shown, status: standing(after, d.pairedAt).status });
  }],

  ['GET', /^\/api\/leaderboard$/, async (req, url) => {
    const q = url.searchParams;
    const period = (['month', 'week', 'day', 'all'].includes(q.get('period')!) ? q.get('period') : 'month') as Period;
    const provider = (PROVIDERS as string[]).includes(q.get('provider')!) ? q.get('provider') as Filters['provider'] : '';
    const f: Filters = {
      period, country: q.get('country') ?? '', provider, model: q.get('model') ?? '', verified: q.get('trust') === 'verified' || q.get('verified') === '1',
      metric: q.get('board') === 'water' ? 'water' : q.get('board') === 'code' ? 'code' : 'tokens',
    };
    const liveOnly = q.get('trust') === 'live';
    const [devs, fresh, review, meId] = await Promise.all([
      devsFor(period, 'ranked', undefined, liveOnly), devsFor(period, 'new', undefined, liveOnly), devsFor(period, 'review', undefined, liveOnly),
      sessionProfile(req).then((p) => p?._id),
    ]);
    const rows = board(f, devs, meId);
    // Public but not yet ranked: shown under the board without a rank.
    const pending = [
      ...board(f, fresh, meId).map(({ rank: _r, ...r }) => ({ ...r, status: 'new' as const })),
      ...board(f, review, meId).map(({ rank: _r, ...r }) => ({ ...r, status: 'review' as const })),
    ];
    const models = [...new Set(devs.flatMap((d) => Object.keys(d.u)).filter((k) => !provider || k.startsWith(provider + '|')).map((k) => k.split('|')[1]))].sort();
    return json({ rows, pending, total: rows.reduce((a, r) => a + r.tokens, 0), waterMin: WATER_MIN[period], label: periodRange(period).label, sample: SAMPLE, models, probationDays: LIMITS.probationDays });
  }],

  // Review queue. Set ADMIN_TOKEN to enable; call with `authorization: Bearer $ADMIN_TOKEN`.
  ['GET', /^\/api\/admin\/flagged$/, async (req) => {
    requireAdmin(req);
    const list = await profiles.find({ 'flags.0': { $exists: true } }).toArray();
    return json(list.map((u) => ({ id: u._id, email: u.email, displayName: u.displayName, flags: u.flags })));
  }],
  ['POST', /^\/api\/admin\/users\/([\w-]+)\/clear-flags$/, async (req, _u, [id]) => {
    requireAdmin(req);
    const r = await profiles.updateOne({ _id: id }, { $unset: { flags: '' } });
    if (!r.matchedCount) fail(404, 'No such user');
    return json({ ok: true });
  }],
];

export async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  try {
    await ensureIndexes();
    for (const [method, re, h] of routes) {
      const m = url.pathname.match(re);
      if (m && req.method === method) return await h(req, url, m.slice(1));
    }
    return fail(404, 'Not found');
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    return json({ error: status === 500 ? 'Server error' : (e as Error).message }, status);
  }
}
