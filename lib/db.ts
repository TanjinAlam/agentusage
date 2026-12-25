import { GridFSBucket, MongoClient } from 'mongodb';
import type { RichDoc } from './richtext.ts';
import type { Category, EntryKind, ToolKind, Weights } from './rankings.ts';
import type { ToolCategory } from './toolkit.ts';
import type { Provider, Verifier } from './data.ts';
import type { Flag, Verification } from './trust.ts';

export type Profile = {
  _id: string; // Better Auth user id
  email: string;
  displayName: string;
  country: string | null; // null until onboarding is finished
  isPublic: boolean;
  createdAt: Date;
  deletedUsageAt?: Date;
  verified?: Partial<Record<Verifier, Verification>>;
  flags?: Flag[];
  /** Public name, unique: agentusage.app/u/{handle}. Unset until claimed in onboarding. */
  handle?: string;
  /** Key from lib/professions.ts, '' or unset when not chosen. Shown as an icon on the leaderboard. */
  profession?: string;
  goal?: Goal; headline?: string; about?: string; location?: string; links?: string[];
  /** Suspended from Community writes by a moderator. Doesn't touch usage ranking. */
  communityBanned?: boolean;
};
export type Goal = 'showcase' | 'clients' | 'role' | 'workflows';
export type Project = {
  _id: string; userId: string; name: string; status: 'shipped' | 'in-progress' | 'prototype';
  summary: string; problem: string; role: 'solo' | 'lead' | 'contributor'; tools: string[];
  liveUrl: string; repoUrl: string; screenshot: { assetId: string; alt: string } | null;
  shippedAt: string; order: number; createdAt: Date;
};
/** What the author edits. Autosave writes only this; the public copy changes on Publish/Update. */
export type PostDraft = { title: string; body: RichDoc; cover: string | null; coverAlt: string; tags: string[]; projectId: string | null };
export type PostPublished = {
  title: string; html: string; excerpt: string; cover: string | null; coverAlt: string; tags: string[];
  projectId: string | null; slug: string; readMins: number;
};
export type Post = {
  _id: string; authorId: string; draft: PostDraft; version: number; published: PostPublished | null;
  /** The draft version that was last published; differs from `version` when there are unpublished edits. */
  publishedVersion?: number;
  status: 'draft' | 'published' | 'unpublished';
  /** Hidden by a moderator; Publish can't undo it. */
  removed?: boolean;
  /** Set once, at the first publish; editing or republishing never changes it, so posts can't re-enter "Latest". */
  firstPublishedAt: Date | null; publishedAt: Date | null; createdAt: Date; updatedAt: Date;
  votes: number; comments: number;
};
export type Comment = {
  _id: string; postId: string; authorId: string; parentId: string | null; body: string;
  createdAt: Date; editedAt?: Date; deleted?: boolean; removed?: boolean;
};
export type PostVote = { _id: string; postId: string; userId: string; createdAt: Date }; // _id = postId:userId
export type Notification = {
  _id: string; // commentId:recipientId, so a retried event notifies once
  recipientId: string; type: 'comment' | 'reply'; postId: string; commentId: string; actorId: string;
  createdAt: Date; readAt?: Date;
};
export type Report = {
  _id: string; // targetType:targetId:reporterId
  targetType: 'post' | 'comment' | 'entry' | 'tool'; targetId: string; reporterId: string; reason: string; note: string;
  status: 'open' | 'removed' | 'dismissed'; createdAt: Date; resolvedAt?: Date;
};
export type RateLimit = { _id: string; n: number; expireAt: Date };
/** A model or coding tool people can vote for. Seeded ones have `addedBy: null` ("Agent Usage"). */
export type BallotEntry = {
  _id: string; kind: EntryKind; name: string; nameKey: string; maker: string; link: string;
  weights?: Weights; toolKind?: ToolKind; openSource?: boolean;
  /** Models: normalized model ids (lib/rankings.ts modelKey) whose reported tokens count as this model's usage. */
  aliases?: string[];
  /** Tools: the companion's provider key (claude, codex, …) whose tokens count as this tool's usage. */
  provider?: string;
  priceIn?: number | null; priceOut?: number | null;
  addedBy: string | null; createdAt: Date; removed?: boolean;
};
/** One vote per category per account per UTC month; changing a pick rewrites the same document. */
export type BallotVote = {
  _id: string; // month:category:userId
  month: string; category: Category; entryId: string; userId: string; note: string; createdAt: Date; updatedAt: Date;
};
/** A tool in the Toolkit directory. One listing per `linkKey`; `votes` is recounted from toolkit_votes after every vote. */
export type ToolkitTool = {
  _id: string; name: string; link: string; linkKey: string; repo: string | null; cat: ToolCategory; summary: string;
  works: string[]; license: string; install: string; votes: number; addedBy: string | null; createdAt: Date; removed?: boolean;
};
export type ToolkitVote = { _id: string; /* toolId:userId */ toolId: string; userId: string; note: string; createdAt: Date };
export type Device = {
  _id: string; userId: string; name: string; version: string; tokenHash: string;
  pairedAt: Date; lastSync: Date | null; revoked: boolean;
};
export type UsageRecord = {
  _id: string; userId: string; deviceId: string; provider: Provider; model: string; family: string;
  date: string; input: number; cached: number; output: number; total: number; verified?: boolean;
  /** CLI 0.7+: the part of `input` written to the prompt cache. Absent on older records (still inside `input`). */
  cacheWrite?: number;
  /** Request-level evidence from CLI 0.5+ (absent for older clients and hand-made uploads). */
  requests?: number; maxContext?: number; maxOutput?: number; digest?: string;
  /** When the server first received this day, and whether that was soon enough to count as live-tracked. */
  firstSeenAt?: Date; live?: boolean;
};
/** CLI 0.8+: one device's line counts for one UTC day. _id = deviceId:date, so a re-sync replaces the day. */
export type CodeDay = { _id: string; userId: string; deviceId: string; date: string; ai: number; committed: number; commits: number; updatedAt: Date;
  /** When this device first sent the day (absent before Dec 2026's Code board); decides whether it counts there. */
  firstSeenAt?: Date };
/** A hashed request ID (Anthropic message ID, session entry, …) and who first uploaded it. */
export type Fingerprint = { _id: string; userId: string; deviceId: string; provider: Provider; date: string };
/** One `agentusage login` in progress (device authorization flow). */
export type CliLogin = {
  _id: string; // sha256 of the secret device code the CLI polls with
  userCode: string; deviceName: string; version: string; expiresAt: Date;
  status: 'pending' | 'approved' | 'denied'; userId?: string;
};
/** A verified provider account (hashed) → the one profile it vouches for. */
export type Claim = { _id: string; userId: string };

const uri = process.env.MONGODB_URI ?? 'mongodb://localhost:27018/?directConnection=true';
// Reuse one client across dev hot reloads and serverless invocations.
const g = globalThis as unknown as { __mongo?: MongoClient };
export const client = (g.__mongo ??= new MongoClient(uri));
export const db = client.db(process.env.MONGODB_DB ?? 'agentusage');

export const profiles = db.collection<Profile>('profiles');
export const devices = db.collection<Device>('devices');
export const records = db.collection<UsageRecord>('records');
export const codeDays = db.collection<CodeDay>('code_days');
export const cliLogins = db.collection<CliLogin>('cli_logins');
export const claims = db.collection<Claim>('claims');
export const fingerprints = db.collection<Fingerprint>('id_fingerprints');
export const projects = db.collection<Project>('projects');
export const posts = db.collection<Post>('posts');
export const comments = db.collection<Comment>('comments');
export const postVotes = db.collection<PostVote>('post_votes');
export const notifications = db.collection<Notification>('notifications');
export const reports = db.collection<Report>('reports');
export const rateLimits = db.collection<RateLimit>('rate_limits');
export const ballot = db.collection<BallotEntry>('ballot');
export const ballotVotes = db.collection<BallotVote>('ballot_votes');
export const toolkit = db.collection<ToolkitTool>('toolkit');
export const toolkitVotes = db.collection<ToolkitVote>('toolkit_votes');
/** Uploaded images (covers, screenshots, inline post images). ponytail: GridFS in the app's Mongo; move to R2 when storage grows. */
export const assets = new GridFSBucket(db, { bucketName: 'assets' });

let indexes: Promise<unknown> | null = null;
export function ensureIndexes() {
  return (indexes ??= Promise.all([
    devices.createIndex({ tokenHash: 1 }, { unique: true }),
    devices.createIndex({ userId: 1 }),
    records.createIndex({ userId: 1, date: 1 }),
    records.createIndex({ date: 1 }),
    codeDays.createIndex({ userId: 1, date: 1 }),
    cliLogins.createIndex({ userCode: 1 }, { unique: true }),
    cliLogins.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    profiles.createIndex({ email: 1 }),
    records.createIndex({ date: 1, live: 1 }),
    fingerprints.createIndex({ userId: 1 }),
    profiles.createIndex({ handle: 1 }, { unique: true, partialFilterExpression: { handle: { $type: 'string' } } }),
    projects.createIndex({ userId: 1, order: 1 }),
    posts.createIndex({ status: 1, firstPublishedAt: -1, _id: -1 }),
    posts.createIndex({ status: 1, firstPublishedAt: -1, votes: -1 }),
    posts.createIndex({ authorId: 1, updatedAt: -1 }),
    comments.createIndex({ postId: 1, parentId: 1, createdAt: 1 }),
    postVotes.createIndex({ userId: 1 }),
    notifications.createIndex({ recipientId: 1, createdAt: -1 }),
    reports.createIndex({ status: 1, createdAt: 1 }),
    rateLimits.createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
    ballot.createIndex({ kind: 1, nameKey: 1 }, { unique: true }),
    ballotVotes.createIndex({ month: 1, category: 1, entryId: 1 }),
    ballotVotes.createIndex({ entryId: 1, month: 1 }),
    toolkit.createIndex({ linkKey: 1 }, { unique: true }),
    toolkit.createIndex({ cat: 1, votes: -1 }),
    toolkitVotes.createIndex({ toolId: 1, createdAt: -1 }),
    toolkitVotes.createIndex({ userId: 1 }),
  ]).catch((e) => { indexes = null; throw e; }));
}
