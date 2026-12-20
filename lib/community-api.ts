// Identity (handles, projects, images) and Community (posts, comments, upvotes, notifications, reports).
// Routes are spread into the one dispatcher in lib/server.ts; the read functions are also used by server-rendered pages.
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import type { Filter, ObjectId } from 'mongodb';
import {
  assets, ballot, comments, notifications, postVotes, posts, profiles, projects, reports, toolkit,
  type Comment, type Post, type PostDraft, type Profile, type Project,
} from './db.ts';
import { body, clientIp, fail, json, limit, newId, requireAdmin, requireAuthor, requireProfile, sessionProfile, type Route } from './http.ts';
import {
  autoHandle, avatarColor, commentRecipients, feedQuery, handleCandidates, handleProblem, initials, MAX_TAGS, normalizeHandle,
  PROJECT_ROLE, PROJECT_STATUS, slugify, TAGS, type FeedSort,
} from './community.ts';
import { ASSET_SRC, emptyDoc, excerpt, isEmpty, plainText, readMinutes, render, renderComment, safeUrl, sanitize } from './richtext.ts';

// ---- people ----

export type PublicUser = { id: string; handle: string; displayName: string; headline: string; location: string; initials: string; color: string };
export const publicUser = (p: Profile): PublicUser => {
  const name = p.displayName || p.handle || 'Someone';
  return { id: p._id, handle: p.handle ?? '', displayName: name, headline: p.headline ?? '', location: p.location ?? '', initials: initials(name), color: avatarColor(p._id) };
};
async function usersById(ids: string[]) {
  const list = await profiles.find({ _id: { $in: [...new Set(ids)] } }).toArray();
  return new Map(list.map((p) => [p._id, publicUser(p)]));
}
const GONE: PublicUser = { id: '', handle: '', displayName: 'Deleted account', headline: '', location: '', initials: '?', color: '#64748B' };

export async function handleStatus(raw: string, viewerId?: string, displayName = '') {
  const handle = normalizeHandle(raw);
  const problem = handleProblem(handle);
  if (problem) return { handle, available: false, problem, suggestions: [] as string[] };
  const taken = await profiles.findOne({ handle, ...(viewerId ? { _id: { $ne: viewerId } } : {}) }, { projection: { _id: 1 } });
  if (!taken) return { handle, available: true, problem: null, suggestions: [] as string[] };
  const candidates = handleCandidates(handle, displayName);
  const used = new Set((await profiles.find({ handle: { $in: candidates } }, { projection: { handle: 1 } }).toArray()).map((p) => p.handle));
  return { handle, available: false, problem: null, suggestions: candidates.filter((c) => !used.has(c)).slice(0, 3) };
}

/** Give a profile without a handle one (base, base-2, base-3…), so its leaderboard row links to a profile page. */
export async function ensureHandle(u: Profile): Promise<string> {
  if (u.handle) return u.handle;
  const base = autoHandle(u.displayName, u.email);
  for (let i = 1; i <= 50; i++) {
    const handle = i === 1 ? base : `${base}-${i}`;
    if (await profiles.findOne({ handle }, { projection: { _id: 1 } })) continue;
    try {
      const r = await profiles.updateOne({ _id: u._id, handle: { $exists: false } }, { $set: { handle } });
      return r.modifiedCount ? handle : (await profiles.findOne({ _id: u._id }))?.handle ?? handle;
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e; // taken in a race: try the next one
    }
  }
  return fail(409, 'Could not pick a handle'); // ponytail: 50 same-name users; a random suffix if that ever happens
}

// ---- images ----

const MAX_IMAGE = 5 * 1024 * 1024;
const SNIFF: [string, (b: Buffer) => boolean][] = [
  ['image/png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/webp', (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'],
];
const assetId = (url: string) => url.slice('/api/assets/'.length);
async function ownsAsset(userId: string, url: string) {
  return ASSET_SRC.test(url) && !!(await assets.find({ _id: assetId(url) as unknown as ObjectId, 'metadata.userId': userId }).limit(1).next());
}

// ---- projects ----

const text = (v: unknown, max: number, what: string) => {
  const s = String(v ?? '').trim();
  if (s.length > max) fail(400, `Keep the ${what} under ${max} characters`);
  return s;
};
const link = (v: unknown, what: string) => {
  const s = String(v ?? '').trim();
  if (!s) return '';
  const u = safeUrl(/^https?:\/\//.test(s) ? s : `https://${s}`);
  if (!u || u.startsWith('mailto:') || u.length > 300) fail(400, `The ${what} isn't a web address`);
  return u!;
};

async function projectFields(b: any, u: Profile): Promise<Omit<Project, '_id' | 'userId' | 'order' | 'createdAt'>> {
  const name = text(b.name, 60, 'project name');
  if (!name) fail(400, 'Give the project a name');
  const tools = Array.isArray(b.tools) ? [...new Set(b.tools.map((t: unknown) => String(t).trim()).filter(Boolean))] as string[] : [];
  if (tools.length > 8 || tools.some((t) => t.length > 30)) fail(400, 'Pick up to 8 tools');
  let screenshot: Project['screenshot'] = null;
  if (b.screenshot?.url) {
    if (!(await ownsAsset(u._id, String(b.screenshot.url)))) fail(400, 'Upload the screenshot again');
    const alt = text(b.screenshot.alt, 200, 'screenshot description');
    if (!alt) fail(400, "Describe the screenshot for people who can't see it");
    screenshot = { assetId: assetId(String(b.screenshot.url)), alt };
  }
  const shippedAt = String(b.shippedAt ?? '').trim();
  if (shippedAt && !/^\d{4}-(0[1-9]|1[0-2])$/.test(shippedAt)) fail(400, 'Use a month like 2026-09');
  return {
    name, tools, screenshot, shippedAt,
    status: b.status in PROJECT_STATUS ? b.status : 'shipped',
    role: b.role in PROJECT_ROLE ? b.role : 'solo',
    summary: text(b.summary, 140, 'one-line description'),
    problem: text(b.problem, 600, 'problem description'),
    liveUrl: link(b.liveUrl, 'live link'), repoUrl: link(b.repoUrl, 'repository link'),
  };
}

export const projectView = (p: Project) => ({
  id: p._id, name: p.name, status: p.status, statusLabel: PROJECT_STATUS[p.status], summary: p.summary, problem: p.problem,
  role: p.role, roleLabel: PROJECT_ROLE[p.role], tools: p.tools, liveUrl: p.liveUrl, repoUrl: p.repoUrl, shippedAt: p.shippedAt,
  screenshot: p.screenshot ? { url: `/api/assets/${p.screenshot.assetId}`, alt: p.screenshot.alt } : null,
});
export type ProjectView = ReturnType<typeof projectView>;
export const projectsOf = async (userId: string) => (await projects.find({ userId }).sort({ order: 1, createdAt: 1 }).toArray()).map(projectView);

// ---- posts ----

async function draftFields(b: any, u: Profile): Promise<PostDraft> {
  const title = String(b.title ?? '').slice(0, 150);
  let doc;
  try { doc = sanitize(b.body ?? emptyDoc()); } catch (e) { return fail(413, (e as Error).message); }
  const cover = b.cover ? String(b.cover) : null;
  if (cover && !(await ownsAsset(u._id, cover))) fail(400, 'Upload the cover image again');
  const tags = [...new Set<string>((Array.isArray(b.tags) ? b.tags : []).map(String))].filter((t) => TAGS.includes(t)).slice(0, MAX_TAGS);
  const projectId = b.projectId ? String(b.projectId) : null;
  if (projectId && !(await projects.findOne({ _id: projectId, userId: u._id }, { projection: { _id: 1 } }))) fail(400, 'That project is gone. Pick another.');
  return { title, body: doc, cover, coverAlt: String(b.coverAlt ?? '').slice(0, 300), tags, projectId };
}

export const postUrl = (p: { _id: string; published: { slug: string } | null }) => `/community/p/${p._id}/${p.published?.slug ?? 'post'}`;
const hasChanges = (p: Post) => p.status !== 'draft' && p.publishedVersion !== p.version;

/** The author's own view of a post, for the editor and dashboard. Never sent to anyone else. */
const editorPost = (p: Post) => ({
  id: p._id, draft: p.draft, version: p.version, status: p.status, removed: !!p.removed,
  url: p.published ? postUrl(p) : null, publishedTitle: p.published?.title ?? null,
  firstPublishedAt: p.firstPublishedAt, publishedAt: p.publishedAt, updatedAt: p.updatedAt,
  votes: p.votes, comments: p.comments, hasChanges: hasChanges(p),
});
export type EditorPost = ReturnType<typeof editorPost>;

const ownPost = async (id: string, u: Profile) => (await posts.findOne({ _id: id, authorId: u._id })) ?? fail(404, 'No such post');

export type PostCard = {
  id: string; url: string; title: string; excerpt: string; cover: string | null; coverAlt: string; tags: string[];
  votes: number; comments: number; readMins: number; date: string; author: PublicUser;
};
const card = (p: Post, author?: PublicUser): PostCard => ({
  id: p._id, url: postUrl(p), title: p.published!.title, excerpt: p.published!.excerpt, cover: p.published!.cover, coverAlt: p.published!.coverAlt,
  tags: p.published!.tags, votes: p.votes, comments: p.comments, readMins: p.published!.readMins,
  date: (p.firstPublishedAt ?? p.publishedAt ?? p.createdAt).toISOString(), author: author ?? GONE,
});

export async function feed(o: { sort: FeedSort; q?: string; tag?: string; offset?: number; limit?: number }) {
  const { filter, sort } = feedQuery(o);
  const n = Math.min(Math.max(o.limit ?? 10, 1), 30);
  // ponytail: offset pagination; switch to a (votes, firstPublishedAt, _id) cursor if the feed gets deep.
  const list = await posts.find(filter as Filter<Post>).sort(sort).skip(Math.max(0, o.offset ?? 0)).limit(n + 1).toArray();
  const users = await usersById(list.map((p) => p.authorId));
  return { posts: list.slice(0, n).map((p) => card(p, users.get(p.authorId))), more: list.length > n };
}

export async function postsBy(authorId: string, max = 50) {
  const list = await posts.find({ authorId, status: 'published', removed: { $ne: true } }).sort({ firstPublishedAt: -1 }).limit(max).toArray();
  const users = await usersById([authorId]);
  return list.map((p) => card(p, users.get(authorId)));
}

/** A post as its page shows it, or null when this viewer may not see it. Authors still see their unpublished posts. */
export async function postPage(id: string, viewerId?: string) {
  const p = await posts.findOne({ _id: id });
  if (!p?.published) return null;
  const isAuthor = !!viewerId && p.authorId === viewerId;
  const live = p.status === 'published' && !p.removed;
  if (!live && !isAuthor) return null;
  const [author, project, vote] = await Promise.all([
    profiles.findOne({ _id: p.authorId }),
    p.published.projectId ? projects.findOne({ _id: p.published.projectId }) : null,
    viewerId ? postVotes.findOne({ _id: `${p._id}:${viewerId}` }) : null,
  ]);
  return {
    id: p._id, url: postUrl(p), ...p.published, author: author ? publicUser(author) : GONE,
    project: project ? { id: project._id, name: project.name } : null,
    date: (p.firstPublishedAt ?? p.publishedAt!).toISOString(), votes: p.votes, comments: p.comments, voted: !!vote,
    isAuthor, state: p.removed ? 'removed' as const : p.status, hasChanges: hasChanges(p),
  };
}
export type PostPage = NonNullable<Awaited<ReturnType<typeof postPage>>>;

const liveFilter = { status: 'published' as const, removed: { $ne: true } };
async function livePost(id: string) {
  return (await posts.findOne({ _id: id, ...liveFilter })) ?? fail(404, 'This post is no longer available');
}
async function recount(postId: string) {
  const [votes, count] = await Promise.all([
    postVotes.countDocuments({ postId }),
    comments.countDocuments({ postId, deleted: { $ne: true }, removed: { $ne: true } }),
  ]);
  await posts.updateOne({ _id: postId }, { $set: { votes, comments: count } });
  return { votes, comments: count };
}

// ---- comments ----

export type CommentView = {
  id: string; author: PublicUser | null; html: string; body?: string; createdAt: string; edited: boolean;
  state: 'ok' | 'deleted' | 'removed'; mine: boolean; byPostAuthor: boolean; replies?: CommentView[];
};

/** The discussion, oldest first, one level of replies. Null when the post isn't public. */
export async function discussion(postId: string, viewerId?: string): Promise<CommentView[] | null> {
  const p = await posts.findOne({ _id: postId, ...liveFilter }, { projection: { authorId: 1 } });
  if (!p) return null;
  // ponytail: whole discussion in one read (capped); paginate top-level comments when posts get hundreds.
  const list = await comments.find({ postId }).sort({ createdAt: 1, _id: 1 }).limit(2000).toArray();
  const users = await usersById(list.map((c) => c.authorId));
  const view = (c: Comment): CommentView => {
    const gone = !!(c.deleted || c.removed);
    const mine = !gone && c.authorId === viewerId;
    return {
      id: c._id, author: gone ? null : users.get(c.authorId) ?? GONE, html: gone ? '' : renderComment(c.body), body: mine ? c.body : undefined,
      createdAt: c.createdAt.toISOString(), edited: !!c.editedAt, state: c.removed ? 'removed' : c.deleted ? 'deleted' : 'ok',
      mine, byPostAuthor: !gone && c.authorId === p.authorId,
    };
  };
  const ok = (c: Comment) => !c.deleted && !c.removed;
  return list.filter((c) => !c.parentId)
    .map((r) => ({ ...view(r), replies: list.filter((c) => c.parentId === r._id && ok(c)).map(view) }))
    .filter((r) => r.state === 'ok' || r.replies.length);
}

// ---- notifications ----

export async function notificationList(userId: string, unreadOnly = false) {
  const list = await notifications.find({ recipientId: userId, ...(unreadOnly ? { readAt: { $exists: false } } : {}) }).sort({ createdAt: -1 }).limit(60).toArray();
  const [ps, cs, users] = await Promise.all([
    posts.find({ _id: { $in: list.map((n) => n.postId) } }, { projection: { status: 1, removed: 1, published: 1 } }).toArray(),
    comments.find({ _id: { $in: list.map((n) => n.commentId) } }).toArray(),
    usersById(list.map((n) => n.actorId)),
  ]);
  return list.map((n) => {
    const p = ps.find((x) => x._id === n.postId), c = cs.find((x) => x._id === n.commentId);
    const available = !!(p?.published && p.status === 'published' && !p.removed && c && !c.deleted && !c.removed);
    const base = { id: n._id, type: n.type, createdAt: n.createdAt.toISOString(), unread: !n.readAt, available };
    if (!available) return base; // never show text from something that's no longer public
    const actor = users.get(n.actorId) ?? GONE;
    const plain = c!.body.replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      ...base, actor, title: p!.published!.title, href: `${postUrl(p as Post)}#c-${c!._id}`,
      excerpt: plain.length > 160 ? plain.slice(0, 157).trimEnd() + '…' : plain,
    };
  });
}
export type NotificationView = Awaited<ReturnType<typeof notificationList>>[number];

// ---- routes ----

const REPORT_REASONS = ['spam', 'harassment', 'off-topic', 'unsafe', 'other'];

export const communityRoutes: Route[] = [
  // Handles: anyone can check (the home page does before sign-in); claiming needs a session.
  ['GET', /^\/api\/handles\/([^/]+)$/, async (req, _u, [h]) => {
    await limit(clientIp(req), 'handle-check', 120, 600);
    const u = await sessionProfile(req);
    return json(await handleStatus(decodeURIComponent(h), u?._id, u?.displayName));
  }],
  ['POST', /^\/api\/me\/handle$/, async (req) => {
    const u = await requireProfile(req);
    await limit(u._id, 'handle-claim', 10, 86400);
    const st = await handleStatus(String((await body(req)).handle ?? ''), u._id, u.displayName);
    if (st.problem) fail(400, st.problem);
    if (!st.available) fail(409, 'That name was just taken. Try another.');
    try {
      await profiles.updateOne({ _id: u._id }, { $set: { handle: st.handle } });
    } catch (e) {
      if ((e as { code?: number }).code === 11000) fail(409, 'That name was just taken. Try another.');
      throw e;
    }
    return json({ handle: st.handle });
  }],

  // Images: covers, screenshots and images inside posts.
  ['POST', /^\/api\/assets$/, async (req) => {
    const u = await requireProfile(req);
    await limit(u._id, 'upload', 60, 3600);
    if (Number(req.headers.get('content-length') ?? 0) > MAX_IMAGE) fail(413, 'Images can be up to 5 MB');
    const buf = Buffer.from(await req.arrayBuffer());
    if (buf.length > MAX_IMAGE) fail(413, 'Images can be up to 5 MB');
    const type = SNIFF.find(([, test]) => buf.length > 12 && test(buf))?.[0] ?? fail(415, 'Use a PNG, JPEG or WebP image');
    // Random 128-bit ids: draft images aren't listed anywhere and their URLs can't be guessed.
    const id = randomBytes(16).toString('hex');
    const up = assets.openUploadStreamWithId(id as unknown as ObjectId, id, { metadata: { userId: u._id, type } });
    up.end(buf);
    await finished(up);
    return json({ url: `/api/assets/${id}` });
  }],
  ['GET', /^\/api\/assets\/([0-9a-f]{32})$/, async (_req, _u, [id]) => {
    const file = await assets.find({ _id: id as unknown as ObjectId }).limit(1).next();
    if (!file) fail(404, 'No such image');
    const stream = Readable.toWeb(assets.openDownloadStream(id as unknown as ObjectId)) as ReadableStream;
    return new Response(stream, {
      headers: {
        'content-type': String(file!.metadata?.type ?? 'application/octet-stream'), 'content-length': String(file!.length),
        'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
      },
    });
  }],

  // Projects
  ['GET', /^\/api\/me\/projects$/, async (req) => json(await projectsOf((await requireProfile(req))._id))],
  ['POST', /^\/api\/me\/projects$/, async (req) => {
    const u = await requireProfile(req);
    await limit(u._id, 'project-write', 120, 3600);
    const count = await projects.countDocuments({ userId: u._id });
    if (count >= 30) fail(409, 'You can have up to 30 projects');
    const p: Project = { _id: newId(), userId: u._id, order: count, createdAt: new Date(), ...(await projectFields(await body(req), u)) };
    await projects.insertOne(p);
    return json(projectView(p));
  }],
  ['PATCH', /^\/api\/me\/projects\/([\w-]+)$/, async (req, _u, [id]) => {
    const u = await requireProfile(req);
    await limit(u._id, 'project-write', 120, 3600);
    const fields = await projectFields(await body(req), u);
    const p = await projects.findOneAndUpdate({ _id: id, userId: u._id }, { $set: fields }, { returnDocument: 'after' });
    return json(projectView(p ?? fail(404, 'No such project')));
  }],
  ['DELETE', /^\/api\/me\/projects\/([\w-]+)$/, async (req, _u, [id]) => {
    const u = await requireProfile(req);
    const r = await projects.deleteOne({ _id: id, userId: u._id });
    if (!r.deletedCount) fail(404, 'No such project');
    await posts.updateMany({ authorId: u._id, 'draft.projectId': id }, { $set: { 'draft.projectId': null } });
    return json({ ok: true });
  }],
  ['POST', /^\/api\/me\/projects\/order$/, async (req) => {
    const u = await requireProfile(req);
    const ids = (await body(req)).ids;
    if (!Array.isArray(ids) || ids.length > 30) fail(400, 'Send the project ids in order');
    await projects.bulkWrite(ids.map((id: unknown, i: number) => ({ updateOne: { filter: { _id: String(id), userId: u._id }, update: { $set: { order: i } } } })));
    return json(await projectsOf(u._id));
  }],

  // Writing: drafts, autosave, publish
  ['GET', /^\/api\/me\/posts$/, async (req) => {
    const u = await requireProfile(req);
    return json((await posts.find({ authorId: u._id }).sort({ updatedAt: -1 }).limit(200).toArray()).map(editorPost));
  }],
  ['POST', /^\/api\/me\/posts$/, async (req) => {
    const u = await requireAuthor(req);
    await limit(u._id, 'post-create', 30, 3600);
    if ((await posts.countDocuments({ authorId: u._id })) >= 500) fail(409, 'You have 500 posts and drafts. Delete some old drafts first.');
    const b = await body(req);
    const now = new Date();
    const p: Post = {
      _id: newId(), authorId: u._id, draft: await draftFields(b.draft ?? {}, u), version: 1, published: null, status: 'draft',
      firstPublishedAt: null, publishedAt: null, createdAt: now, updatedAt: now, votes: 0, comments: 0,
    };
    await posts.insertOne(p);
    return json(editorPost(p));
  }],
  ['GET', /^\/api\/me\/posts\/([\w-]+)$/, async (req, _u, [id]) => json(editorPost(await ownPost(id, await requireProfile(req))))],
  ['PATCH', /^\/api\/me\/posts\/([\w-]+)$/, async (req, _u, [id]) => {
    const u = await requireAuthor(req);
    await limit(u._id, 'autosave', 1200, 3600);
    const b = await body(req);
    const draft = await draftFields(b.draft ?? {}, u);
    const p = await posts.findOneAndUpdate(
      { _id: id, authorId: u._id, version: Number(b.version) },
      { $set: { draft, updatedAt: new Date() }, $inc: { version: 1 } },
      { returnDocument: 'after' },
    );
    if (!p) {
      await ownPost(id, u);
      fail(409, 'This post was changed in another tab or window. Reload to get the latest version.');
    }
    return json(editorPost(p!));
  }],
  ['POST', /^\/api\/me\/posts\/([\w-]+)\/publish$/, async (req, _u, [id]) => {
    const u = await requireAuthor(req);
    await limit(u._id, 'publish', 30, 3600);
    const p = await ownPost(id, u);
    if (p.removed) fail(403, "A moderator removed this post, so it can't be published again.");
    if (Number((await body(req)).version) !== p.version) fail(409, 'This post was changed in another tab or window. Reload to get the latest version.');
    const d = p.draft;
    const title = d.title.trim();
    if (!title) fail(400, 'Add a title before publishing');
    if (isEmpty(d.body)) fail(400, 'Write something before publishing');
    if (d.cover && !d.coverAlt.trim()) fail(400, "Describe the cover image for people who can't see it");
    if (d.body.content.some((n) => n.type === 'image' && !String(n.attrs?.alt ?? '').trim())) fail(400, "Describe every image for people who can't see it");
    const now = new Date();
    const published = {
      title, html: render(d.body), excerpt: excerpt(d.body), cover: d.cover, coverAlt: d.coverAlt.trim(), tags: d.tags,
      projectId: d.projectId, slug: slugify(title), readMins: readMinutes(d.body),
    };
    // Conditional on the version and on not being removed, so a concurrent edit or moderator action wins.
    const r = await posts.findOneAndUpdate(
      { _id: id, authorId: u._id, version: p.version, removed: { $ne: true } },
      { $set: { published, status: 'published', publishedAt: now, publishedVersion: p.version, firstPublishedAt: p.firstPublishedAt ?? now } },
      { returnDocument: 'after' },
    );
    if (!r) fail(409, 'This post was changed in another tab or window. Reload to get the latest version.');
    return json(editorPost(r!));
  }],
  ['POST', /^\/api\/me\/posts\/([\w-]+)\/unpublish$/, async (req, _u, [id]) => {
    const u = await requireProfile(req);
    const r = await posts.findOneAndUpdate({ _id: id, authorId: u._id, status: 'published' }, { $set: { status: 'unpublished' } }, { returnDocument: 'after' });
    return json(editorPost(r ?? await ownPost(id, u)));
  }],
  ['DELETE', /^\/api\/me\/posts\/([\w-]+)$/, async (req, _u, [id]) => {
    const u = await requireProfile(req);
    const r = await posts.deleteOne({ _id: id, authorId: u._id });
    if (!r.deletedCount) fail(404, 'No such post');
    await Promise.all([comments.deleteMany({ postId: id }), postVotes.deleteMany({ postId: id }), notifications.deleteMany({ postId: id })]);
    return json({ ok: true });
  }],

  // Reading
  ['GET', /^\/api\/community\/posts$/, async (_req, url) => {
    const q = url.searchParams;
    return json(await feed({
      sort: q.get('sort') === 'top' ? 'top' : 'latest', q: q.get('q') ?? '', tag: q.get('tag') ?? '',
      offset: Number(q.get('offset') ?? 0) || 0, limit: Number(q.get('limit') ?? 10) || 10,
    }));
  }],
  ['GET', /^\/api\/community\/posts\/([\w-]+)\/comments$/, async (req, _u, [id]) => {
    const list = await discussion(id, (await sessionProfile(req))?._id);
    return json(list ?? fail(404, 'This post is no longer available'));
  }],

  // Discussion
  ['POST', /^\/api\/community\/posts\/([\w-]+)\/comments$/, async (req, _u, [id]) => {
    const u = await requireAuthor(req);
    await limit(u._id, 'comment', 30, 600);
    const p = await livePost(id);
    const b = await body(req);
    const text = String(b.body ?? '').trim();
    if (!text) fail(400, 'Write a comment first');
    if (text.length > 5000) fail(400, 'Keep comments under 5,000 characters');
    let parent: Comment | null = null, repliedTo: Comment | null = null;
    if (b.parentId) {
      repliedTo = parent = await comments.findOne({ _id: String(b.parentId), postId: id, deleted: { $ne: true }, removed: { $ne: true } });
      if (!parent) fail(404, "That comment isn't available to reply to");
      // One level of replies: answering a reply attaches to its thread, and notifies the reply's author.
      if (parent!.parentId) parent = await comments.findOne({ _id: parent!.parentId, postId: id }) ?? fail(404, "That comment isn't available to reply to");
    }
    const c: Comment = { _id: newId(), postId: id, authorId: u._id, parentId: parent?._id ?? null, body: text, createdAt: new Date() };
    await comments.insertOne(c);
    const counts = await recount(id);
    const to = commentRecipients(u._id, p.authorId, repliedTo?.authorId ?? null);
    if (to.length) {
      await notifications.bulkWrite(to.map((r) => ({
        updateOne: {
          filter: { _id: `${c._id}:${r.id}` }, upsert: true,
          update: { $setOnInsert: { recipientId: r.id, type: r.type, postId: id, commentId: c._id, actorId: u._id, createdAt: c.createdAt } },
        },
      })));
    }
    return json({ id: c._id, ...counts });
  }],
  ['PATCH', /^\/api\/community\/comments\/([\w-]+)$/, async (req, _u, [id]) => {
    const u = await requireAuthor(req);
    await limit(u._id, 'comment', 30, 600);
    const text = String((await body(req)).body ?? '').trim();
    if (!text) fail(400, 'Write a comment first');
    if (text.length > 5000) fail(400, 'Keep comments under 5,000 characters');
    const c = await comments.findOne({ _id: id, authorId: u._id, deleted: { $ne: true }, removed: { $ne: true } }) ?? fail(404, 'No such comment');
    await livePost(c.postId);
    await comments.updateOne({ _id: id }, { $set: { body: text, editedAt: new Date() } });
    return json({ ok: true });
  }],
  ['DELETE', /^\/api\/community\/comments\/([\w-]+)$/, async (req, _u, [id]) => {
    const u = await requireProfile(req);
    const c = await comments.findOneAndUpdate({ _id: id, authorId: u._id, deleted: { $ne: true } }, { $set: { deleted: true, body: '' } });
    if (!c) fail(404, 'No such comment');
    await notifications.deleteMany({ commentId: id });
    return json(await recount(c!.postId));
  }],
  ['PUT', /^\/api\/community\/posts\/([\w-]+)\/upvote$/, async (req, _u, [id]) => {
    const u = await requireAuthor(req);
    await limit(u._id, 'vote', 120, 600);
    const p = await livePost(id);
    if (p.authorId === u._id) fail(403, "You can't upvote your own post");
    await postVotes.updateOne({ _id: `${id}:${u._id}` }, { $setOnInsert: { postId: id, userId: u._id, createdAt: new Date() } }, { upsert: true });
    return json({ voted: true, ...(await recount(id)) });
  }],
  ['DELETE', /^\/api\/community\/posts\/([\w-]+)\/upvote$/, async (req, _u, [id]) => {
    const u = await requireProfile(req);
    await limit(u._id, 'vote', 120, 600);
    await postVotes.deleteOne({ _id: `${id}:${u._id}` });
    return json({ voted: false, ...(await recount(id)) });
  }],
  ['POST', /^\/api\/community\/reports$/, async (req) => {
    const u = await requireProfile(req);
    await limit(u._id, 'report', 20, 3600);
    const b = await body(req);
    const targetType = (['post', 'comment', 'entry', 'tool'] as const).find((t) => t === b.targetType) ?? fail(400, 'Report a post, a comment, a ranking entry or a tool');
    const targetId = String(b.targetId ?? '');
    const exists = targetType === 'post' ? await posts.findOne({ _id: targetId }, { projection: { _id: 1 } })
      : targetType === 'comment' ? await comments.findOne({ _id: targetId }, { projection: { _id: 1 } })
      : targetType === 'tool' ? await toolkit.findOne({ _id: targetId }, { projection: { _id: 1 } })
      : await ballot.findOne({ _id: targetId }, { projection: { _id: 1 } });
    if (!exists) fail(404, 'Nothing to report there');
    if (!REPORT_REASONS.includes(b.reason)) fail(400, 'Pick a reason');
    await reports.updateOne(
      { _id: `${targetType}:${targetId}:${u._id}` },
      { $setOnInsert: { targetType, targetId, reporterId: u._id, reason: b.reason, note: String(b.note ?? '').slice(0, 500), status: 'open', createdAt: new Date() } },
      { upsert: true },
    );
    return json({ ok: true });
  }],

  // Notifications
  ['GET', /^\/api\/me\/notifications$/, async (req, url) => json(await notificationList((await requireProfile(req))._id, url.searchParams.get('filter') === 'unread'))],
  ['POST', /^\/api\/me\/notifications\/read$/, async (req) => {
    const u = await requireProfile(req);
    const ids = (await body(req)).ids;
    await notifications.updateMany(
      { recipientId: u._id, readAt: { $exists: false }, ...(Array.isArray(ids) ? { _id: { $in: ids.map(String) } } : {}) },
      { $set: { readAt: new Date() } },
    );
    return json({ unread: await notifications.countDocuments({ recipientId: u._id, readAt: { $exists: false } }) });
  }],

  // Moderation (ADMIN_TOKEN). ponytail: API only; add a moderator page when reports need more than one person.
  ['GET', /^\/api\/admin\/reports$/, async (req) => {
    requireAdmin(req);
    const list = await reports.find({ status: 'open' }).sort({ createdAt: 1 }).limit(200).toArray();
    const [ps, cs] = await Promise.all([
      posts.find({ _id: { $in: list.filter((r) => r.targetType === 'post').map((r) => r.targetId) } }).toArray(),
      comments.find({ _id: { $in: list.filter((r) => r.targetType === 'comment').map((r) => r.targetId) } }).toArray(),
    ]);
    return json(list.map((r) => {
      const p = ps.find((x) => x._id === r.targetId), c = cs.find((x) => x._id === r.targetId);
      return {
        id: r._id, targetType: r.targetType, targetId: r.targetId, reason: r.reason, note: r.note, createdAt: r.createdAt,
        target: p ? { title: p.published?.title ?? p.draft.title, text: p.published?.excerpt ?? plainText(p.draft.body).slice(0, 500), authorId: p.authorId, url: postUrl(p) }
          : c ? { text: c.body.slice(0, 500), authorId: c.authorId, postId: c.postId } : null,
      };
    }));
  }],
  ['POST', /^\/api\/admin\/reports\/(.+)$/, async (req, _u, [rid]) => {
    requireAdmin(req);
    const r = await reports.findOne({ _id: decodeURIComponent(rid) }) ?? fail(404, 'No such report');
    const action = (await body(req)).action === 'remove' ? 'remove' : 'dismiss';
    if (action === 'remove') {
      if (r.targetType === 'post') await posts.updateOne({ _id: r.targetId }, { $set: { removed: true } });
      else if (r.targetType === 'entry') await ballot.updateOne({ _id: r.targetId }, { $set: { removed: true } });
      else if (r.targetType === 'tool') await toolkit.updateOne({ _id: r.targetId }, { $set: { removed: true } });
      else {
        const c = await comments.findOneAndUpdate({ _id: r.targetId }, { $set: { removed: true } });
        if (c) await recount(c.postId);
      }
    }
    await reports.updateMany({ targetType: r.targetType, targetId: r.targetId, status: 'open' }, { $set: { status: action === 'remove' ? 'removed' : 'dismissed', resolvedAt: new Date() } });
    return json({ ok: true });
  }],
  ['POST', /^\/api\/admin\/users\/([\w-]+)\/community-ban$/, async (req, _u, [id]) => {
    requireAdmin(req);
    const banned = (await body(req)).banned !== false;
    const r = await profiles.updateOne({ _id: id }, banned ? { $set: { communityBanned: true } } : { $unset: { communityBanned: '' } });
    if (!r.matchedCount) fail(404, 'No such user');
    return json({ ok: true, banned });
  }],
];
