import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiShare, codeLine, codeSum, board, compact, modelFamily, modelRows, handleOf, periodRange, sampleDevs, snapshot, type Dev, validCodeDay } from './data.ts';

const all = { period: 'month', country: '', provider: '', model: '' } as const;

test('board ranks by tokens, descending', () => {
  const rows = board(all, sampleDevs('month'));
  assert.equal(rows.length, 12);
  assert.equal(rows[0].name, 'Nadia Rahman');
  assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].tokens >= r.tokens));
  assert.ok(rows.every((r) => r.isSample));
});

test('filters narrow rows and drop zero-usage developers', () => {
  const devs = sampleDevs('month');
  assert.deepEqual(board({ ...all, country: 'BD' }, devs).map((r) => r.name), ['Nadia Rahman', 'Farhan Kabir']);
  const mini = board({ ...all, provider: 'codex', model: 'gpt-mini' }, devs);
  assert.deepEqual(mini.map((r) => r.name), ['Sam Ortiz', 'Farhan Kabir']);
  assert.ok(mini.every((r) => r.source === 'Codex'));
  assert.deepEqual(board({ ...all, model: 'kimi' }, devs).map((r) => [r.name, r.source]), [['Emma Walsh', 'Pi'], ['Aiko Tanaka', 'OpenCode']]);
  assert.equal(board({ ...all, country: 'GB', provider: 'codex' }, devs).length, 0);
});

test('me is flagged and sources combine providers', () => {
  const me: Dev = { id: 'u1', name: 'Tanjin', country: 'BD', sync: 'just now', u: { 'claude|claude-opus': 5, 'codex|gpt': 1, 'opencode|glm': 2 } };
  const rows = board(all, [me], 'u1');
  assert.equal(rows[0].isMe, true);
  assert.equal(rows[0].source, 'Claude Code + Codex + OpenCode');
  assert.equal(board({ ...all, provider: 'opencode' }, [me], 'u1')[0].tokens, 2);
});

test('each row shows its top model within the active filters', () => {
  const me: Dev = { id: 'u1', name: 'Tanjin', country: 'BD', sync: 'just now',
    u: { 'claude|claude-opus': 9, 'claude|claude-fable': 4, 'codex|gpt': 6 },
    m: { 'claude|claude-opus|claude-opus-5-5': 5, 'claude|claude-opus|claude-opus-4-8': 4, 'claude|claude-fable|claude-fable-5-2': 4, 'codex|gpt|gpt-6.1-sol': 6 } };
  assert.equal(board(all, [me])[0].model, 'gpt-6.1-sol');
  assert.equal(board({ ...all, provider: 'claude' }, [me])[0].model, 'claude-opus-5-5');
  assert.equal(board({ ...all, model: 'claude-fable' }, [me])[0].model, 'claude-fable-5-2');
  const noModels: Dev = { ...me, m: undefined };
  assert.equal(board(all, [noModels])[0].model, '');
  assert.ok(board(all, sampleDevs('month')).every((r) => r.model));
});

test('real model ids map to filter families', () => {
  const cases: [string, string][] = [
    ['claude-opus-5-5', 'claude-opus'], ['claude-fable-5-1', 'claude-fable'], ['gpt-5.6-sol', 'gpt'],
    ['gpt-5-codex-mini', 'gpt-mini'], ['kimi-k2.6:cloud', 'kimi'], ['qwen/qwen3.5-9b', 'qwen'],
    ['glm-5.2', 'glm'], ['gemini-3-flash', 'gemini-flash'], ['o4-mini', 'openai-o'],
  ];
  for (const [m, f] of cases) assert.equal(modelFamily(m), f, m);
});

test('period ranges are inclusive UTC days', () => {
  const now = new Date('2026-09-30T12:00:00Z');
  assert.deepEqual(periodRange('month', now), { from: '2026-09-01', to: '2026-09-30', label: 'September 2026' });
  assert.equal(periodRange('week', now).from, '2026-09-24');
  assert.equal(periodRange('all', now).from, '');
});

test('snapshot respects include toggles', () => {
  const o = { style: 'terminal', theme: 'dark', frame: 'indigo', size: 'landscape', period: 'month', rank: false, models: false, country: false } as const;
  const st = { total: 1e6, rankCountry: 1, rankGlobal: 3, active: '2 of 30 days', models: [['claude-opus-5-5', 1e6]] as [string, number][], periodArg: '2026-09' };
  const text = snapshot(o, 'Tanjin', 'BD', st).lines.map((l) => l.map((s) => s.t).join('')).join('\n');
  assert.ok(!text.includes('rank') && !text.includes('Bangladesh') && !text.includes('models'));
  assert.equal(handleOf('Chloé  Martin!'), 'chlo-martin');
});

test('compact token counts read like CodexBar', () => {
  const cases: [number, string][] = [
    [4_607_000_000, '4.6B'], [181_700_000, '182M'], [13_700_000, '13.7M'], [2_354_600_000, '2.4B'],
    [999_960_000, '1B'], [950_000, '950K'], [999, '999'], [12_000_000_000_000, '12T'], [1_000_000, '1M'],
  ];
  for (const [n, s] of cases) assert.equal(compact(n), s, String(n));
});

test('rows carry the profession, empty when not chosen', () => {
  const dev: Dev = { id: 'u1', name: 'A', country: 'BD', profession: 'devops-engineer', sync: '', u: { 'codex|gpt': 3 } };
  assert.equal(board(all, [dev])[0].profession, 'devops-engineer');
  assert.equal(board(all, [{ ...dev, profession: undefined }])[0].profession, '');
});

test('modelRows: tokens and last-used day per model inside the range', () => {
  const recs = [
    { model: 'claude-opus-5-5', date: '2026-12-20', total: 10 }, { model: 'claude-opus-5-5', date: '2026-12-18', total: 5 },
    { model: 'claude-fable-5-2', date: '2026-12-10', total: 40 }, { model: 'gpt-6.2-sol', date: '2026-12-19', total: 0 },
  ];
  assert.deepEqual(modelRows(recs, '2026-12-14', '2026-12-20'), [{ model: 'claude-opus-5-5', tokens: 15, lastUsed: '2026-12-20' }]);
  assert.deepEqual(modelRows(recs, '', '2026-12-20').map((r) => r.model), ['claude-fable-5-2', 'claude-opus-5-5']);
});

test('code line counts: sums by period, caps the agent share, rejects bad days', () => {
  const days = [
    { date: '2026-12-24', ai: 300, committed: 1000, commits: 4 },
    { date: '2026-12-25', ai: 900, committed: 600, commits: 2 },
  ];
  const day = codeSum(days, '2026-12-25', '2026-12-25');
  assert.deepEqual(day, { ai: 900, committed: 600, commits: 2 });
  assert.equal(aiShare(day), 100);
  assert.equal(aiShare(codeSum(days, '', '2026-12-25')), 75);
  assert.equal(aiShare({ ai: 5, committed: 0, commits: 0 }), null);
  const ok = { date: '2026-12-25', ai_lines: 10, commit_lines: 3, commits: 1 };
  assert.ok(validCodeDay(ok, '2026-12-25'));
  assert.ok(!validCodeDay({ ...ok, date: '2026-12-26' }, '2026-12-25'));
  assert.ok(!validCodeDay({ ...ok, ai_lines: -1 }, '2026-12-25'));
  assert.ok(!validCodeDay({ ...ok, commits: 1.5 }, '2026-12-25'));
});

test('code line and leaderboard code columns', () => {
  assert.equal(codeLine({ ai: 6300, committed: 7100, commits: 26 }), '7.1K lines committed this week · ~89% written by agents');
  assert.equal(codeLine({ ai: 500, committed: 0, commits: 0 }), '');
  const devs: Dev[] = [
    { id: 'a', name: 'A', country: 'BD', sync: '', u: { 'claude|claude-opus': 10 }, c: { ai: 50, committed: 200, shipped: 50 } },
    { id: 'b', name: 'B', country: 'BD', sync: '', u: { 'claude|claude-opus': 20 } },
  ];
  const rows = board({ period: 'all', country: '', provider: '', model: '' }, devs);
  assert.deepEqual(rows.map((r) => [r.name, r.committed, r.aiPct]), [['B', 0, null], ['A', 200, 25]]);
});

test('code board ranks by shipped lines and leaves out people without any', () => {
  const devs: Dev[] = [
    { id: 'a', name: 'A', country: 'BD', sync: '', u: { 'claude|claude-opus': 2e6 }, c: { ai: 900, committed: 1000, shipped: 900 } },
    { id: 'b', name: 'B', country: 'BD', sync: '', u: { 'claude|claude-opus': 1e6 }, c: { ai: 4000, committed: 3000, shipped: 3000 } },
    { id: 'c', name: 'C', country: 'BD', sync: '', u: { 'claude|claude-opus': 9e6 } },
  ];
  const rows = board({ period: 'all', country: '', provider: '', model: '', metric: 'code' }, devs);
  assert.deepEqual(rows.map((r) => [r.rank, r.name, r.shipped, r.perM]), [[1, 'B', 3000, 3000], [2, 'A', 900, 450]]);
});
