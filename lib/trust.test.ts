import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { checkUpload, usageRatioOutlier, verifyClaude, verifyCodex, verifyCursor, type Fetch, type Prior } from './trust.ts';
import { checkClient, clientHash, untar, versionLess } from './client-integrity.ts';

const today = '2026-09-30';
const ev = (requests: number, maxContext: number, maxOutput: number, digest = 'v1:' + 'a'.repeat(64)) => ({ requests, maxContext, maxOutput, digest });

test('upload: rejects future, ancient and impossible records', () => {
  const { rejected } = checkUpload([
    { key: 'a', date: '2026-10-05', total: 1 },
    { key: 'b', date: '2019-01-01', total: 1 },
    { key: 'c', date: '2026-09-29', total: 20e9 },
    { key: 'd', date: '2026-10-01', total: 5 }, // tomorrow is fine: timezones
  ], new Map(), new Map(), today);
  assert.deepEqual(rejected.map((r) => r.index), [0, 1, 2]);
});

test('upload: physics — requests must be able to carry the reported tokens', () => {
  const { rejected } = checkUpload([
    { key: 'ok', date: '2026-09-29', total: 90e6, evidence: ev(200, 735_256, 5_220) },     // a real day
    { key: 'ctx', date: '2026-09-29', total: 5e6, evidence: ev(1, 5e6, 10) },             // one 5M-token request
    { key: 'out', date: '2026-09-29', total: 300e3, evidence: ev(1, 10, 300e3) },         // a 300k-token reply
    { key: 'sum', date: '2026-09-29', total: 1e9, evidence: ev(10, 900e3, 30e3) },        // 1B tokens in 10 requests
    { key: 'zero', date: '2026-09-29', total: 10, evidence: ev(0, 0, 0) },
  ], new Map(), new Map(), today);
  assert.deepEqual(rejected.map((r) => r.index), [1, 2, 3, 4]);
});

test('upload: flags implausible days, request rates and rewritten history, not normal growth', () => {
  const existing = new Map<string, Prior>([
    ['old', { total: 100e6 }], ['recent', { total: 100e6 }], ['oldSmall', { total: 100e6 }],
    ['oldDigest', { total: 50e6, digest: 'v1:' + '1'.repeat(64) }], ['sameDigest', { total: 50e6, digest: 'v1:' + '2'.repeat(64) }],
  ]);
  const { flags, rejected } = checkUpload([
    { key: 'old', date: '2026-09-01', total: 400e6 },      // no digest: old day quadrupled → rewrite
    { key: 'oldSmall', date: '2026-09-02', total: 105e6 }, // no digest: small growth → fine
    { key: 'recent', date: '2026-09-29', total: 900e6 },   // recent days grow freely
    { key: 'big', date: '2026-09-28', total: 2e9 },
    { key: 'oldDigest', date: '2026-09-03', total: 51e6, evidence: ev(100, 900e3, 30e3, 'v1:' + '9'.repeat(64)) }, // small growth with a new digest → fine
    { key: 'sameDigest', date: '2026-09-04', total: 50e6, evidence: ev(100, 900e3, 30e3, 'v1:' + '2'.repeat(64)) }, // unchanged re-sync
    { key: 'busy', date: '2026-09-27', total: 1e6, evidence: ev(25_000, 1000, 100) },
  ], existing, new Map([['2026-09-28', { tokens: 1.5e9, requests: 0 }]]), today);
  assert.equal(rejected.length, 0);
  assert.deepEqual(flags.map((f) => [f.rule, f.date]), [
    ['history-rewrite', '2026-09-01'], ['daily-cap', '2026-09-28'], ['request-rate', '2026-09-27'],
  ]);
});

test('Claude tokens-per-percent outliers need enough peers', () => {
  const peers = [10e6, 12e6, 9e6, 11e6, 10e6, 13e6, 8e6, 10e6, 12e6, 11e6];
  assert.equal(usageRatioOutlier(15e6, peers), null);
  assert.match(usageRatioOutlier(40e6, peers)!, /over 3× the median of 10 verified users/);
  assert.equal(usageRatioOutlier(400e6, peers.slice(0, 5)), null); // too few to judge
});

// A fake npm package, built with a minimal tar writer, to exercise the client tripwire end to end.
function tarOf(files: Record<string, string>) {
  const blocks: Buffer[] = [];
  for (const [name, body] of Object.entries(files)) {
    const h = Buffer.alloc(512);
    h.write(`package/${name}`, 0); h.write('0000644\0', 100); h.write(Buffer.byteLength(body).toString(8).padStart(11, '0') + '\0', 124);
    h.write('0', 156); h.write('ustar\0', 257);
    blocks.push(h, Buffer.from(body), Buffer.alloc((512 - (Buffer.byteLength(body) % 512)) % 512));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

test('client tripwire: matches published files under either package name, flags edits, tolerates unpublished versions', async () => {
  const files = { 'autosync.js': 'a', 'bin.js': 'b'.repeat(700), 'collect.js': 'c', 'README.md': 'r' };
  assert.deepEqual(Object.keys(untar(tarOf(files))).sort(), Object.keys(files).sort());
  const tgz = gzipSync(tarOf(files));
  const { createHash } = await import('node:crypto');
  const integrity = 'sha512-' + createHash('sha512').update(tgz).digest('base64');
  const npm = (async (url: string) => {
    // 0.5.0 exists only under the old name, 0.6.0 only under the new one.
    if (url === 'https://registry.npmjs.org/@piash.tanjin%2fagent-usage/0.5.0' || url === 'https://registry.npmjs.org/agentusage-cli/0.6.0') return Response.json({ dist: { tarball: 'https://t/x.tgz', integrity } });
    if (url === 'https://t/x.tgz') return new Response(tgz);
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
  const good = clientHash(files);
  assert.deepEqual(await checkClient(`0.5.0+${good}`, npm), { version: '0.5.0', status: 'ok' });
  assert.deepEqual(await checkClient(`0.6.0+${good}`, npm), { version: '0.6.0', status: 'ok' });
  assert.deepEqual(await checkClient(`0.5.0+${clientHash({ ...files, 'bin.js': 'edited' })}`, npm), { version: '0.5.0', status: 'modified' });
  assert.deepEqual(await checkClient(`9.9.9+${good}`, npm), { version: '9.9.9', status: 'unpublished' });
  assert.deepEqual(await checkClient(null, npm), { version: null, status: 'missing' });
  assert.ok(versionLess('0.4.0', '0.5.0') && !versionLess('0.10.0', '0.9.0'));
});

// A fake OpenAI: our own RSA key, served as its JWKS.
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const nowMs = Date.parse('2026-09-30T12:00:00Z');
function idToken(claims: Record<string, unknown>, key = privateKey, kid = 'k1') {
  const head = b64({ alg: 'RS256', kid, typ: 'JWT' }) + '.' + b64(claims);
  return head + '.' + sign('RSA-SHA256', Buffer.from(head), key).toString('base64url');
}
const baseClaims = {
  iss: 'https://auth.openai.com', aud: ['app_EMoamEEZ73f0CkXaXp7hrann'], iat: nowMs / 1000 - 8 * 86400, exp: nowMs / 1000 - 8 * 86400 + 3600,
  email: 'Me@Example.com', email_verified: true, sub: 'auth0|x',
  'https://api.openai.com/auth': { chatgpt_plan_type: 'plus', chatgpt_user_id: 'user-1' },
};
const fakeFetch = (routes: Record<string, (init?: RequestInit) => unknown>): Fetch => (async (url: string, init?: RequestInit) => {
  const h = routes[url];
  if (!h) return new Response('nope', { status: 404 });
  const body = h(init);
  return body instanceof Response ? body : Response.json(body);
}) as Fetch;
const openai = fakeFetch({ 'https://auth.openai.com/.well-known/jwks.json': () => ({ keys: [jwk] }) });

test('codex: accepts an expired-but-signed token, reads plan and email', async () => {
  const v = await verifyCodex(idToken(baseClaims), 'me@example.com', openai, nowMs);
  assert.equal(v.plan, 'plus');
  assert.equal(v.emailMatches, true);
  assert.match(v.account, /^[0-9a-f]{32}$/);
});

test('codex: rejects forged, foreign and stale tokens', async () => {
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  await assert.rejects(verifyCodex(idToken(baseClaims, other), 'x', openai, nowMs), /Signature check failed/);
  await assert.rejects(verifyCodex(idToken({ ...baseClaims, aud: ['someone-else'] }), 'x', openai, nowMs), /not issued to the Codex CLI/);
  await assert.rejects(verifyCodex(idToken({ ...baseClaims, iat: nowMs / 1000 - 40 * 86400 }), 'x', openai, nowMs), /40 days old/);
  // tamper with claims after signing
  const [h, , s] = idToken(baseClaims).split('.');
  const tampered = [h, b64({ ...baseClaims, 'https://api.openai.com/auth': { chatgpt_plan_type: 'pro', chatgpt_user_id: 'user-1' } }), s].join('.');
  await assert.rejects(verifyCodex(tampered, 'x', openai, nowMs), /Signature check failed/);
});

test('claude: asks Anthropic for the account and weekly usage', async () => {
  const seen: string[] = [];
  const anthropic = fakeFetch({
    'https://api.anthropic.com/api/oauth/profile': (init) => {
      seen.push((init?.headers as Record<string, string>).authorization);
      return { account: { uuid: 'acc-1', email_address: 'me@example.com' }, organization: { rate_limit_tier: 'default_claude_max_20x' } };
    },
    'https://api.anthropic.com/api/oauth/usage': () => ({ seven_day: { utilization: 41.6 } }),
  });
  const v = await verifyClaude('sk-ant-oat01-test', 'me@example.com', anthropic, nowMs);
  assert.deepEqual([v.plan, v.emailMatches, v.note], ['default_claude_max_20x', true, 'weekly limit 42% used when verified']);
  assert.deepEqual(seen, ['Bearer sk-ant-oat01-test']);
  await assert.rejects(verifyClaude('bad', 'x', fakeFetch({ 'https://api.anthropic.com/api/oauth/profile': () => new Response('', { status: 401 }) }), nowMs), /rejected the login/);
});

test('cursor: imports token usage from Cursor, paginating', async () => {
  const token = 'h.' + b64({ sub: 'auth0|user_abc' }) + '.s';
  const cookies: string[] = [];
  const ev = (ts: string, model: string, i: number) => ({ timestamp: String(Date.parse(ts)), model, tokenUsage: { inputTokens: i, outputTokens: 10, cacheReadTokens: 100, cacheWriteTokens: 5 } });
  const pages: Record<number, unknown[]> = {
    1: [ev('2026-09-01T10:00:00Z', 'claude-4.5-sonnet', 50), ev('2026-09-01T11:00:00Z', 'claude-4.5-sonnet', 50)],
    2: [ev('2026-09-02T10:00:00Z', 'gpt-5', 20), { timestamp: '1', model: 'x' }], // second has no token usage
  };
  const cursor = fakeFetch({
    'https://cursor.com/api/auth/me': (init) => { cookies.push((init?.headers as Record<string, string>).cookie); return { sub: 'auth0|user_abc', email: 'me@example.com' }; },
    'https://cursor.com/api/dashboard/get-filtered-usage-events': (init) => {
      const { page } = JSON.parse(String(init?.body));
      return { totalUsageEventsCount: 4, usageEventsDisplay: pages[page] ?? [] };
    },
  });
  const { verification, events } = await verifyCursor(token, 'me@example.com', cursor, nowMs);
  assert.equal(cookies[0], `WorkosCursorSessionToken=user_abc%3A%3A${token}`);
  assert.deepEqual(events, [
    { model: 'claude-4.5-sonnet', date: '2026-09-01', input: 55, cached: 100, output: 10 },
    { model: 'claude-4.5-sonnet', date: '2026-09-01', input: 55, cached: 100, output: 10 },
    { model: 'gpt-5', date: '2026-09-02', input: 25, cached: 100, output: 10 },
  ]);
  assert.equal(verification.emailMatches, true);
});
