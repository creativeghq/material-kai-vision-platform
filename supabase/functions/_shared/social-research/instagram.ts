/** Public Instagram posts and profiles, read through Zernio on an Instagram account the workspace connected with Facebook Login. */
import { zernioApi, ZernioApiError } from '../zernio.ts';

export type ReadFailure = 'facebook_login_needed' | 'hashtag_limit' | 'not_found' | 'upstream';

export class ReadError extends Error {
  constructor(message: string, readonly kind: ReadFailure) { super(message); }
}

/** A figure Instagram did not return is null (unknown), never 0. */
export interface ResearchPost {
  platform: 'instagram';
  external_id: string;
  url: string;
  author_handle: string | null;
  author_followers: number | null;
  caption: string | null;
  posted_at: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  thumbnail_url: string | null;
}

export interface CreatorProfile {
  handle: string;
  display_name: string | null;
  followers: number | null;
  following: number | null;
  posts_count: number | null;
  avatar_url: string | null;
  bio: string | null;
}

// deno-lint-ignore no-explicit-any
type Json = any;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** `@name`, a bare name or a profile URL. */
export function cleanHandle(raw: string): string | null {
  const m = raw.trim().match(/instagram\.com\/([A-Za-z0-9._]+)/i);
  const h = (m ? m[1] : raw.trim()).replace(/^@/, '');
  return /^[A-Za-z0-9._]{1,60}$/.test(h) ? h : null;
}

/** One hashtag in Instagram's own form: "bathroom tiles" and "#BathroomTiles" are the same tag. */
export function cleanTag(raw: string): string | null {
  const t = raw.normalize('NFC').replace(/[#\s]/g, '').toLowerCase();
  return /^[\p{L}\p{M}\p{N}_]{1,100}$/u.test(t) ? t : null;
}

export function toResearchPost(m: Json, author: { handle: string; followers: number | null } | null): ResearchPost | null {
  const id = str(m?.id);
  const url = str(m?.permalink);
  if (!id || !url) return null;
  return {
    platform: 'instagram',
    external_id: id,
    url,
    author_handle: author?.handle ?? null,
    author_followers: author?.followers ?? null,
    caption: str(m.caption),
    posted_at: str(m.timestamp),
    views: num(m.viewCount),
    likes: num(m.likeCount),
    comments: num(m.commentsCount),
    thumbnail_url: str(m.thumbnailUrl) ?? (m.mediaType === 'IMAGE' ? str(m.mediaUrl) : null),
  };
}

export function readFailure(e: unknown): ReadError {
  if (!(e instanceof ZernioApiError)) return new ReadError(`Instagram could not be read: ${e instanceof Error ? e.message : String(e)}`, 'upstream');
  let body: Json = {};
  try { body = JSON.parse(e.bodyText); } catch { /* the status is reported below */ }
  const code = str(body?.code) ?? '';
  if (code.endsWith('_requires_facebook_login')) {
    return new ReadError('Your Instagram account must be connected through Facebook. Connect it again with the Facebook option.', 'facebook_login_needed');
  }
  if (code === 'instagram_hashtag_search_limit_reached') {
    return new ReadError('Instagram allows 30 different hashtags in 7 days and this account has used them. Search one you already searched, or try again later.', 'hashtag_limit');
  }
  const said = str(body?.error) ?? e.bodyText.slice(0, 200);
  if (e.status === 404) return new ReadError(`Instagram found nothing there: ${said}`, 'not_found');
  return new ReadError(`Instagram could not be read (HTTP ${e.status}): ${said}`, 'upstream');
}

/** Tries each connected account: one connected without Facebook cannot do these reads, another may. */
async function read(accounts: string[], path: string): Promise<Json> {
  let last: ReadError | null = null;
  for (const id of accounts) {
    try {
      return await zernioApi('GET', `/accounts/${encodeURIComponent(id)}/instagram/${path}`, undefined, { retries: 0, timeoutMs: 30_000 });
    } catch (e) {
      last = readFailure(e);
      if (last.kind !== 'facebook_login_needed' && last.kind !== 'hashtag_limit') throw last;
    }
  }
  throw last ?? new ReadError('No Instagram account is connected.', 'facebook_login_needed');
}

const list = (v: unknown): Json[] => (Array.isArray(v) ? v : []);

export interface HashtagResult { media: Json[]; posts: ResearchPost[]; tags_used: number | null; tags_limit: number | null }

export async function hashtagPosts(accounts: string[], tag: string): Promise<HashtagResult> {
  const j = await read(accounts, `hashtag-search?hashtag=${encodeURIComponent(tag)}&limit=50`);
  const seen = new Set<string>();
  const media = [...list(j.topMedia), ...list(j.recentMedia)].filter((m) => m?.id && !seen.has(m.id) && !!seen.add(m.id));
  return {
    media,
    posts: media.map((m) => toResearchPost(m, null)).filter((p): p is ResearchPost => !!p),
    tags_used: num(j.recentlySearchedCount),
    tags_limit: num(j.weeklySearchLimit),
  };
}

/** Business and creator accounts only: Instagram does not serve personal or private ones. */
export async function creatorRead(accounts: string[], handle: string, limit: number): Promise<{ profile: CreatorProfile; media: Json[]; posts: ResearchPost[] }> {
  const j = await read(accounts, `business-discovery?username=${encodeURIComponent(handle)}&limit=${limit}`);
  const p = j.profile;
  if (!p) throw new ReadError('Instagram returned no profile for that name.', 'upstream');
  const profile: CreatorProfile = {
    handle: str(p.username) ?? handle, display_name: str(p.name), followers: num(p.followersCount), following: num(p.followsCount),
    posts_count: num(p.mediaCount), avatar_url: str(p.profilePictureUrl), bio: str(p.biography),
  };
  const media = list(j.media);
  return { profile, media, posts: media.map((m) => toResearchPost(m, profile)).filter((x): x is ResearchPost => !!x) };
}

/** The video file of a stored post, read again because Instagram's links expire. Null for a picture or licensed music. */
export async function videoUrlOf(accounts: string[], post: { external_id: string; author_handle: string | null; search_query: string | null }): Promise<string | null> {
  const media = post.author_handle ? (await creatorRead(accounts, post.author_handle, 25)).media
    : post.search_query ? (await hashtagPosts(accounts, post.search_query)).media : [];
  const m = media.find((x) => x?.id === post.external_id);
  return m?.mediaType === 'VIDEO' ? str(m.mediaUrl) : null;
}
