import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MeResponse } from './api.ts';
import { FLAG_HELP, getRankedSteps, standingBadge } from './standing.ts';

const now = Date.parse('2026-12-20T12:00:00Z');
const me = (over: Partial<MeResponse> = {}, user: Partial<MeResponse['user']> = {}) => ({
  user: { isPublic: true, verified: {}, flags: [], ...user }, unread: 0, hasUsage: true, needsOnboarding: false, status: 'ranked', rankableFrom: null,
  devices: [{ id: 'd', name: 'MacBook', version: '0.8.0', pairedAt: '2026-12-01T00:00:00Z', lastSync: '2026-12-20T11:00:00Z', revoked: false }],
  ...over,
}) as MeResponse;
const todo = (m: MeResponse) => getRankedSteps(m, 'agentusage-cli', now).filter((s) => !s.done).map((s) => s.key);

test('a connected, public, ranked user only has verification left', () => {
  assert.deepEqual(todo(me()), ['verify']);
  assert.deepEqual(standingBadge(me()), ['On the board', 'b-connected']);
});

test('an old or silent companion keeps the sync step open', () => {
  const old = me({ devices: [{ ...me().devices[0], version: '0.4.0' }] });
  assert.deepEqual(todo(old), ['sync', 'code', 'verify']);
  assert.match(getRankedSteps(old, 'agentusage-cli', now)[1].detail, /MacBook runs an old companion/);
  assert.deepEqual(todo(me({ devices: [{ ...me().devices[0], lastSync: '2026-12-18T00:00:00Z' }] })), ['sync', 'verify']);
});

test('flagged users get advice per rule, once each', () => {
  const flagged = me({ status: 'review' }, { flags: [
    { rule: 'shared-logs', date: '2026-11-01', detail: '', at: '' }, { rule: 'shared-logs', date: '2026-11-02', detail: '', at: '' },
  ] });
  const review = getRankedSteps(flagged, 'agentusage-cli', now)[0];
  assert.deepEqual([review.key, review.notes], ['review', [FLAG_HELP['shared-logs']]]);
  assert.deepEqual(standingBadge(flagged), ['Under review', 'b-partial']);
});

test('no usage, private and new accounts', () => {
  assert.deepEqual(todo(me({ hasUsage: false, devices: [] })), ['connect', 'sync', 'verify']);
  assert.equal(standingBadge(me({}, { isPublic: false }))[0], 'Private');
  assert.match(standingBadge(me({ status: 'new', rankableFrom: '2026-12-27T00:00:00Z' }))[0], /^Joins Dec 2[67]$/);
});

test('a companion older than 0.8 is asked to update for the Code board', () => {
  assert.deepEqual(todo(me({ devices: [{ ...me().devices[0], version: '0.7.0' }] })), ['code', 'verify']);
});
