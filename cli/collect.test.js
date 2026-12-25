import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { collect, collectCode } from './collect.js';
import { execFileSync } from 'node:child_process';

const j = (...lines) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
const tmp = () => mkdtempSync(join(tmpdir(), 'au-'));
const dir = (...p) => { const d = join(...p); mkdirSync(d, { recursive: true }); return d; };
const strip = ({ provider, model, date, input_tokens, cached_input_tokens, output_tokens }) =>
  [provider, model, date, input_tokens, cached_input_tokens, output_tokens];

test('Claude: dedupes streamed lines and resumed sessions; Codex: takes deltas', async () => {
  const root = tmp();
  const usage = { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 7 };
  const msg = { type: 'assistant', timestamp: '2026-09-29T23:59:00Z', message: { id: 'm1', model: 'claude-opus-5-5', usage, content: 'SECRET PROMPT' } };
  writeFileSync(join(dir(root, 'claude', 'proj', 'sess', 'subagents'), 'a.jsonl'), j(msg, msg, { type: 'user', message: { content: 'SECRET' } }));
  writeFileSync(join(root, 'claude', 'proj', 'resumed.jsonl'), j(msg));
  writeFileSync(join(dir(root, 'codex', '2026', '09'), 'rollout.jsonl'), j(
    { type: 'turn_context', payload: { model: 'gpt-5.6-sol' } },
    { timestamp: '2026-09-30T10:00:00Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 5 } } } },
    { timestamp: '2026-09-30T10:01:00Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 250, cached_input_tokens: 140, output_tokens: 9 } } } },
  ));
  const { records } = await collect({ claude: [join(root, 'claude')], codex: [join(root, 'codex')] }, ['claude', 'codex']);
  assert.deepEqual(records.map(strip), [
    ['claude', 'claude-opus-5-5', '2026-09-29', 15, 100, 7],
    ['codex', 'gpt-5.6-sol', '2026-09-30', 110, 140, 9],
  ]);
  assert.ok(!JSON.stringify(records).includes('SECRET'));
  // Cache writes ride along as a subset of input; Codex has none.
  assert.deepEqual(records.map((r) => r.cache_write_tokens), [5, 0]);
});

test('Pi: dedupes forked entries by session + entry id', async () => {
  const root = tmp();
  const entry = { type: 'message', id: 'e1', timestamp: '2026-07-16T08:46:01Z', message: { role: 'assistant', model: 'kimi-k2.6:cloud', usage: { input: 100, output: 20, cacheRead: 50, cacheWrite: 10, reasoning: 5 } } };
  const d = dir(root, 'pi', '--proj--');
  writeFileSync(join(d, 'a.jsonl'), j({ type: 'session', id: 's1' }, entry, { type: 'message', id: 'u1', message: { role: 'user', content: 'SECRET' } }));
  writeFileSync(join(d, 'fork.jsonl'), j({ type: 'session', id: 's1' }, entry)); // same session copied
  const { records } = await collect({ pi: [join(root, 'pi')] }, ['pi']);
  assert.deepEqual(records.map(strip), [['pi', 'kimi-k2.6:cloud', '2026-07-16', 110, 50, 20]]);
  assert.equal(records[0].cache_write_tokens, 10);
});

test('OpenCode: reads assistant token counts from SQLite', async () => {
  const file = join(tmp(), 'opencode.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE message (id TEXT, session_id TEXT, time_created INT, time_updated INT, data TEXT)');
  const ins = db.prepare('INSERT INTO message VALUES (?, ?, 0, 0, ?)');
  ins.run('m1', 's', JSON.stringify({ role: 'assistant', modelID: 'qwen/qwen3.5-9b', time: { created: Date.parse('2026-07-29T10:00:00Z') }, tokens: { input: 30, output: 4, reasoning: 2, cache: { read: 60, write: 6 } } }));
  ins.run('m2', 's', JSON.stringify({ role: 'user', time: { created: 1 }, content: 'SECRET' }));
  db.close();
  const { records } = await collect({ opencode: [file] }, ['opencode']);
  assert.deepEqual(records.map(strip), [['opencode', 'qwen/qwen3.5-9b', '2026-07-29', 36, 60, 6]]);
  assert.equal(records[0].cache_write_tokens, 6);
});

test('A source that fails is skipped, not fatal: other sources still upload', async () => {
  const root = tmp();
  const file = join(root, 'opencode.db');
  new DatabaseSync(file).close(); // OpenCode installed, but no message table (seen in the wild)
  const msg = { type: 'assistant', timestamp: '2026-09-29T10:00:00Z', message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 7 } } };
  writeFileSync(join(dir(root, 'claude', 'p'), 'a.jsonl'), j(msg));
  const { records, found } = await collect({ claude: [join(root, 'claude')], opencode: [file] }, ['opencode', 'claude']);
  assert.deepEqual(records.map(strip), [['claude', 'claude-opus-5-5', '2026-09-29', 10, 0, 7]]);
  assert.match(found.opencode, /no such table/);
});

test('Muse: counts completed turns only, cached is a subset of input', async () => {
  const root = tmp();
  const ev = (id, kind, usage, model) => ({ schema_version: 1, id, record_type: 'event', payload_type: 'runtime.session', payload_schema_version: 1, recorded_at: Date.parse('2026-08-07T12:00:00Z') * 1000, payload: { event: { kind, usage, model } } });
  writeFileSync(join(dir(root, '2026', '08', '07', 'abc'), 'session.jsonl'), j(
    ev('1', 'model_completed', { input_tokens: 100, output_tokens: 10, cached_input_tokens: 70 }, 'llama-5'),
    ev('1', 'model_completed', { input_tokens: 100, output_tokens: 10, cached_input_tokens: 70 }, 'llama-5'), // duplicate id
    ev('2', 'automated_review_completed', { input_tokens: 20, output_tokens: 2 }, { model_id: 'llama-5' }),
    ev('3', 'resource_usage_sampled', { input_tokens: 999, output_tokens: 999 }, 'llama-5'),
  ));
  const { records } = await collect({ muse: [root] }, ['muse']);
  assert.deepEqual(records.map(strip), [['muse', 'llama-5', '2026-08-07', 50, 70, 12]]);
});

test('Gemini CLI: input includes cached, thoughts count as output', async () => {
  const root = tmp();
  writeFileSync(join(dir(root, 'projhash', 'chats'), 'session-2026-09-01.json'), JSON.stringify({
    sessionId: 's', messages: [
      { id: 'u', type: 'user', content: 'SECRET' },
      { id: 'g', type: 'gemini', model: 'gemini-3-pro', timestamp: '2026-09-01T09:00:00Z', tokens: { input: 500, output: 40, cached: 300, thoughts: 10, tool: 0, total: 550 } },
    ],
  }));
  const { records, found } = await collect({ gemini: [root] }, ['gemini']);
  assert.deepEqual(records.map(strip), [['gemini', 'gemini-3-pro', '2026-09-01', 200, 300, 50]]);
  assert.deepEqual(found, { gemini: 1 });
});

test('evidence: request counts, largest request, stable digest that changes when a log is edited', async () => {
  const root = tmp();
  const line = (id, input, read, out) => ({ type: 'assistant', timestamp: '2026-10-01T10:00:00Z', message: { id, model: 'claude-opus-5-5', usage: { input_tokens: input, cache_read_input_tokens: read, output_tokens: out } } });
  const d = dir(root, 'claude', 'proj');
  writeFileSync(join(d, 'a.jsonl'), j(line('msg_a', 10, 900, 40), line('msg_b', 20, 100, 400)));
  const dirs = { claude: [join(root, 'claude')] };
  const [r] = (await collect(dirs, ['claude'])).records;
  assert.equal(r.requests, 2);
  assert.equal(r.max_context, 910);
  assert.equal(r.max_output, 400);
  assert.match(r.digest, /^v1:[0-9a-f]{64}$/);
  assert.equal(r.ids.length, 2);
  assert.ok(r.ids.every((x) => /^[0-9a-f]{16}$/.test(x)));
  assert.ok(!JSON.stringify(r).includes('msg_a')); // only hashes leave the machine

  // Same logs read again (or copied into a resumed session file) → same commitment.
  writeFileSync(join(d, 'resumed.jsonl'), j(line('msg_a', 10, 900, 40)));
  const [again] = (await collect(dirs, ['claude'])).records;
  assert.equal(again.digest, r.digest);
  assert.deepEqual(again.ids, r.ids);

  // Editing a past request's numbers changes the commitment.
  writeFileSync(join(d, 'a.jsonl'), j(line('msg_a', 10, 900, 40), line('msg_b', 20, 100, 4000)));
  writeFileSync(join(d, 'resumed.jsonl'), '');
  const [edited] = (await collect(dirs, ['claude'])).records;
  assert.notEqual(edited.digest, r.digest);
});

test('code: counts agent-written lines and the user\'s own commits, nothing else', async () => {
  const root = tmp();
  const repo = dir(root, 'repo');
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  g('init', '-q'); g('config', 'user.email', 'me@example.com'); g('config', 'user.name', 'Me');
  writeFileSync(join(repo, 'a.js'), 'one\ntwo\nthree\n');
  writeFileSync(join(repo, 'package-lock.json'), '{}\n'.repeat(50));
  g('add', '.'); g('commit', '-q', '-m', 'mine', '--date', '2026-12-24T10:00:00Z');
  writeFileSync(join(repo, 'b.js'), 'x\n');
  g('add', '.'); g('-c', 'user.email=other@example.com', 'commit', '-q', '-m', 'theirs', '--date', '2026-12-24T11:00:00Z');

  const edit = { type: 'user', uuid: 'u1', cwd: repo, timestamp: '2026-12-24T09:00:00Z', toolUseResult: { filePath: join(repo, 'a.js'), structuredPatch: [{ lines: [' ctx', '-old', '+new1', '+new2'] }] } };
  const create = { type: 'user', uuid: 'u2', cwd: repo, timestamp: '2026-12-24T09:05:00Z', toolUseResult: { type: 'create', filePath: join(repo, 'c.js'), content: 'a\nb\nc\nd', structuredPatch: [] } };
  writeFileSync(join(dir(root, 'claude', 'p'), 's.jsonl'), j(edit, edit, create));
  const patch = '*** Begin Patch\n*** Add File: d.js\n+1\n+2\n*** End Patch';
  writeFileSync(join(dir(root, 'codex', '2026'), 'r.jsonl'), j(
    { type: 'session_meta', payload: { cwd: repo } },
    { timestamp: '2026-12-24T12:00:00Z', type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'c1', name: 'exec', input: `text(await tools.apply_patch(${JSON.stringify(patch)}))` } },
  ));

  const days = await collectCode({ claude: [join(root, 'claude')], codex: [join(root, 'codex')] });
  // 2 edited + 4 created (Claude, resumed copy ignored) + 2 patched (Codex); 3 committed lines in 1 commit, lockfile and other author left out.
  assert.deepEqual(days, [{ date: '2026-12-24', ai_lines: 8, commit_lines: 3, commits: 1 }]);
  assert.ok(!JSON.stringify(days).includes('repo'));
});
