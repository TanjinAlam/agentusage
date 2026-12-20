import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoHandle, commentRecipients, feedQuery, handleCandidates, handleProblem, normalizeHandle, slugify, DAY } from './community.ts';
import { excerpt, readMinutes, render, renderComment, sanitize } from './richtext.ts';

test('handles: format rules and reserved names', () => {
  assert.equal(handleProblem('tarabose'), null);
  assert.equal(handleProblem('tara-bose-2'), null);
  for (const bad of ['ab', 'a'.repeat(31), 'Tara', 'tara_bose', '-tara', 'tara-', 'ta--ra', 'admin', 'api', 'www', 'u']) assert.ok(handleProblem(bad), bad);
  assert.equal(normalizeHandle('  @TaraBose '), 'tarabose');
  const alts = handleCandidates('tara', 'Tara Bose');
  assert.ok(alts.length >= 3 && alts.every((a) => !handleProblem(a) && a !== 'tara'));
  assert.equal(alts[0], 'tara-bose');
});

test('slugs are ascii, bounded, and never empty', () => {
  assert.equal(slugify('How I split a 4,000-line refactor!'), 'how-i-split-a-4-000-line-refactor');
  assert.equal(slugify('Café déjà vu'), 'cafe-deja-vu');
  assert.equal(slugify('ঢাকার বাস'), 'post');
  assert.ok(slugify('x'.repeat(200)).length <= 80);
});

test('feed: Latest and Top this week only match public posts, with stable ordering', () => {
  const now = new Date('2026-10-18T12:00:00Z');
  const latest = feedQuery({ sort: 'latest', now });
  assert.deepEqual(latest.filter, { status: 'published', removed: { $ne: true } });
  assert.deepEqual(latest.sort, { firstPublishedAt: -1, _id: -1 });
  const top = feedQuery({ sort: 'top', now, tag: 'Workflows' });
  assert.deepEqual(top.filter.firstPublishedAt, { $gte: new Date(now.getTime() - 7 * DAY) });
  assert.equal(top.filter['published.tags'], 'Workflows');
  assert.deepEqual(top.sort, { votes: -1, firstPublishedAt: -1, _id: -1 });
  // Search text is escaped, never a raw regex.
  const q = feedQuery({ sort: 'latest', q: 'a.*(b' }).filter.$or as { 'published.title': { $regex: string } }[];
  assert.equal(q[0]['published.title'].$regex, 'a\\.\\*\\(b');
});

test('comment notifications: no self-notify, one per person', () => {
  assert.deepEqual(commentRecipients('b', 'a', null), [{ id: 'a', type: 'comment' }]);
  assert.deepEqual(commentRecipients('a', 'a', null), []);
  assert.deepEqual(commentRecipients('c', 'a', 'b'), [{ id: 'b', type: 'reply' }, { id: 'a', type: 'comment' }]);
  assert.deepEqual(commentRecipients('c', 'a', 'a'), [{ id: 'a', type: 'reply' }]);
  assert.deepEqual(commentRecipients('a', 'a', 'b'), [{ id: 'b', type: 'reply' }]);
  assert.deepEqual(commentRecipients('b', 'a', 'b'), [{ id: 'a', type: 'comment' }]);
});

test('rich text: only allowlisted nodes, marks and links survive', () => {
  const doc = sanitize({
    type: 'doc', content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Plan <first>' }] },
      { type: 'paragraph', content: [
        { type: 'text', text: 'safe', marks: [{ type: 'link', attrs: { href: 'https://example.com/?a=1&b="2"' } }, { type: 'bold' }] },
        { type: 'text', text: ' evil', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }, { type: 'textStyle', attrs: { color: 'red' } }] },
        { type: 'html', text: '<script>alert(1)</script>' },
      ] },
      { type: 'iframe', attrs: { src: 'https://evil.example' } },
      { type: 'image', attrs: { src: 'https://tracker.example/pixel.gif', alt: 'x' } },
      { type: 'image', attrs: { src: '/api/assets/0123456789abcdef0123456789abcdef', alt: 'A "chart"', onerror: 'alert(1)' } },
      { type: 'codeBlock', attrs: { language: '"><script>' }, content: [{ type: 'text', text: '<b>x</b>', marks: [{ type: 'bold' }] }] },
      { type: 'bulletList', content: [{ type: 'paragraph' }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] },
      { type: 'text', text: 'loose text at the top' },
    ],
  });
  const html = render(doc);
  assert.equal(html,
    '<h2>Plan &lt;first&gt;</h2>' +
    '<p><strong><a href="https://example.com/?a=1&amp;b=%222%22" rel="nofollow ugc noopener" target="_blank">safe</a></strong> evil</p>' +
    '<figure><img src="/api/assets/0123456789abcdef0123456789abcdef" alt="A &quot;chart&quot;" loading="lazy"></figure>' +
    '<pre><code>&lt;b&gt;x&lt;/b&gt;</code></pre>' +
    '<ul><li><p>one</p></li></ul>');
  assert.ok(!/script|javascript|iframe|onerror|tracker/.test(html));
  assert.deepEqual(sanitize(null).content, [{ type: 'paragraph' }]);
  assert.throws(() => sanitize({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(500000) }] }] }));
});

test('rich text: excerpt and read time', () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
  const doc = sanitize({ type: 'doc', content: [{ type: 'heading', content: [{ type: 'text', text: 'Skip me' }] }, { type: 'paragraph', content: [{ type: 'text', text: words(700) }] }] });
  assert.equal(readMinutes(doc), 3);
  const ex = excerpt(doc, 60);
  assert.ok(ex.endsWith('…') && ex.length <= 61 && ex.startsWith('word0 word1'));
});

test('comments: escaped text with links, inline code and code blocks', () => {
  assert.equal(
    renderComment('Try <b>this</b>: https://example.com/a?b=1&c=2.\n\nUse `npx x` then\n```sh\nrm -rf <dir>\n```'),
    '<p>Try &lt;b&gt;this&lt;/b&gt;: <a href="https://example.com/a?b=1&amp;c=2" rel="nofollow ugc noopener" target="_blank">https://example.com/a?b=1&amp;c=2</a>.</p>' +
    '<p>Use <code>npx x</code> then</p><pre><code>rm -rf &lt;dir&gt;</code></pre>');
  assert.ok(!renderComment('javascript:alert(1) <img src=x onerror=alert(1)>').includes('<img'));
});

test('autoHandle: a valid handle from the name, else the email, else a fallback', () => {
  assert.equal(autoHandle('Ridom Rayhan'), 'ridom-rayhan');
  assert.equal(autoHandle('Md. Mahinur Alam'), 'md-mahinur-alam');
  assert.equal(autoHandle('José Núñez'), 'jose-nunez');
  assert.equal(autoHandle('রিদম', 'ridom.r@example.com'), 'ridom-r');
  assert.equal(autoHandle('Admin', 'x@example.com'), 'builder'); // reserved name, short email
  for (const n of ['Ridom Rayhan', 'A Very Long Display Name That Goes On And On']) assert.equal(handleProblem(autoHandle(n)), null);
});
