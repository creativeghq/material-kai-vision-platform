/** ScrapeCreators client for PUBLIC Instagram / TikTok data, always on the workspace's own key. Import-free. */

const API = 'https://api.scrapecreators.com';
const TIMEOUT_MS = 30_000;

export type Platform = 'tiktok' | 'instagram';
export type ProviderFailure = 'bad_key' | 'no_credits' | 'not_found' | 'upstream';

export class ProviderError extends Error {
  constructor(message: string, readonly kind: ProviderFailure, readonly status: number | null = null) {
    super(message);
  }
}

/** A figure the provider did not return is null (unknown), never 0. */
export interface ResearchPost {
  platform: Platform;
  external_id: string;
  url: string;
  author_handle: string | null;
  author_followers: number | null;
  caption: string | null;
  posted_at: string | null;
  duration_seconds: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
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

export interface PublicComment { text: string; likes: number | null }

// deno-lint-ignore no-explicit-any
type Json = any;

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const first = <T>(...vals: (T | null | undefined)[]): T | null => vals.find((v) => v !== null && v !== undefined) ?? null;

/** Unix seconds, unix milliseconds or an ISO string. */
function toIso(v: unknown): string | null {
  const n = num(v);
  if (n !== null && typeof v !== 'string') return new Date(n > 1e12 ? n : n * 1000).toISOString();
  const s = str(v);
  if (!s) return null;
  if (/^\d+$/.test(s)) return toIso(Number(s));
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

async function call(key: string, path: string, params: Record<string, string | number | boolean | null | undefined>): Promise<Json> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') qs.set(k, String(v));
  let res: Response;
  try {
    res = await fetch(`${API}${path}?${qs}`, { headers: { 'x-api-key': key }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new ProviderError(`ScrapeCreators did not answer: ${e instanceof Error ? e.message : String(e)}`, 'upstream');
  }
  const text = await res.text();
  let json: Json = null;
  try { json = JSON.parse(text); } catch { /* reported below */ }
  const said = str(json?.message) ?? str(json?.error) ?? text.slice(0, 200);
  if (res.status === 401 || res.status === 403) throw new ProviderError(`ScrapeCreators refused the key: ${said}`, 'bad_key', res.status);
  if (res.status === 402) throw new ProviderError(`The ScrapeCreators account is out of credits: ${said}`, 'no_credits', res.status);
  if (res.status === 404) throw new ProviderError(`ScrapeCreators found nothing there: ${said}`, 'not_found', res.status);
  if (!res.ok || json === null) throw new ProviderError(`ScrapeCreators failed (HTTP ${res.status}): ${said}`, 'upstream', res.status);
  // The provider can answer 200 with a refusal in the body.
  if (json.success === false) throw new ProviderError(`ScrapeCreators could not read that: ${said}`, 'upstream', res.status);
  return json;
}

export function platformOfUrl(url: string): Platform | null {
  let host: string;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return 'tiktok';
  if (host === 'instagram.com' || host.endsWith('.instagram.com')) return 'instagram';
  return null;
}

/** `@name`, a bare name or a profile URL. */
export function cleanHandle(raw: string): string | null {
  let h = raw.trim();
  const m = h.match(/(?:tiktok\.com\/@|instagram\.com\/)([A-Za-z0-9._]+)/i);
  if (m) h = m[1];
  h = h.replace(/^@/, '');
  return /^[A-Za-z0-9._]{1,60}$/.test(h) ? h : null;
}

export function vttToText(vtt: unknown): string | null {
  const s = str(vtt);
  if (!s) return null;
  const lines = s.split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && l !== 'WEBVTT' && !/-->/.test(l) && !/^\d+$/.test(l) && !/^(NOTE|Kind:|Language:)/.test(l));
  const out = lines.join(' ').replace(/\s+/g, ' ').trim();
  return out || null;
}

export function normalizeTikTok(a: Json): ResearchPost | null {
  if (!a || typeof a !== 'object') return null;
  const id = str(a.aweme_id) ?? str(a.id);
  if (!id) return null;
  const handle = str(a.author?.unique_id) ?? str(a.author?.uniqueId);
  const stats = a.statistics ?? a.stats ?? {};
  const duration = num(a.video?.duration);
  // The object's own follower count is 0 on most responses; only a positive one is a reading.
  const followers = num(a.author?.follower_count);
  return {
    platform: 'tiktok',
    external_id: id,
    // Built from the id: the sample `url` / `share_url` fields can point at another video.
    url: handle ? `https://www.tiktok.com/@${handle}/video/${id}` : (str(a.share_url) ?? `https://www.tiktok.com/video/${id}`),
    author_handle: handle,
    author_followers: followers && followers > 0 ? followers : null,
    caption: str(a.desc),
    posted_at: toIso(a.create_time ?? a.createTime),
    duration_seconds: duration === null ? null : duration >= 1000 ? Math.round(duration / 100) / 10 : duration,
    views: num(stats.play_count ?? stats.playCount),
    likes: num(stats.digg_count ?? stats.diggCount),
    comments: num(stats.comment_count ?? stats.commentCount),
    shares: num(stats.share_count ?? stats.shareCount),
    saves: num(stats.collect_count ?? stats.collectCount),
    thumbnail_url: str(a.video?.cover?.url_list?.[0]) ?? str(a.video?.origin_cover?.url_list?.[0]) ?? str(a.video?.dynamic_cover?.url_list?.[0]),
  };
}

/** One reader for the three Instagram shapes: reels search, a user's reels, and a single post. */
export function normalizeInstagram(m: Json): ResearchPost | null {
  if (!m || typeof m !== 'object') return null;
  const code = str(m.shortcode) ?? str(m.code);
  const id = str(m.pk) ?? str(m.id) ?? code;
  if (!id) return null;
  const owner = m.owner ?? m.user ?? {};
  const url = str(m.url) ?? (code ? `https://www.instagram.com/reel/${code}/` : null);
  if (!url) return null;
  const caption = typeof m.caption === 'string' ? m.caption
    : str(m.caption?.text) ?? str(m.edge_media_to_caption?.edges?.[0]?.node?.text);
  return {
    platform: 'instagram',
    external_id: id.split('_')[0],
    url,
    author_handle: str(owner.username),
    author_followers: num(owner.follower_count ?? owner.edge_followed_by?.count),
    caption: str(caption),
    posted_at: toIso(first(m.taken_at, m.taken_at_timestamp, m.created_at)),
    duration_seconds: num(m.video_duration),
    views: num(first(m.play_count, m.ig_play_count, m.video_play_count, m.video_view_count)),
    likes: num(first(m.like_count, m.edge_media_preview_like?.count)),
    comments: num(first(m.comment_count, m.edge_media_to_parent_comment?.count)),
    shares: num(m.reshare_count),
    saves: null,
    thumbnail_url: str(m.thumbnail_src) ?? str(m.display_url) ?? str(m.image_versions2?.candidates?.[0]?.url),
  };
}

const keep = (rows: (ResearchPost | null)[]): ResearchPost[] => {
  const seen = new Set<string>();
  return rows.filter((r): r is ResearchPost => !!r && !seen.has(r.external_id) && !!seen.add(r.external_id));
};

/** Free: validates the key and returns the remaining provider credits. */
export async function creditBalance(key: string): Promise<number | null> {
  const j = await call(key, '/v1/account/credit-balance', {});
  return num(j.creditCount ?? j.credits_remaining);
}

function tiktokWindow(days: number): string {
  if (days <= 1) return 'yesterday';
  if (days <= 7) return 'this-week';
  if (days <= 31) return 'this-month';
  if (days <= 92) return 'last-3-months';
  if (days <= 183) return 'last-6-months';
  return 'all-time';
}
function instagramWindow(days: number): string | null {
  if (days <= 7) return 'last-week';
  if (days <= 31) return 'last-month';
  if (days <= 366) return 'last-year';
  return null;
}

/** One provider credit per page read. A leading `#` searches a TikTok hashtag. */
export async function searchPosts(
  key: string, platform: Platform, query: string, opts: { sinceDays: number; pages: number },
): Promise<{ posts: ResearchPost[]; pagesRead: number }> {
  const out: (ResearchPost | null)[] = [];
  let pagesRead = 0;
  if (platform === 'tiktok') {
    const hashtag = query.startsWith('#') ? query.slice(1).trim() : null;
    let cursor: string | number | null = null;
    for (let page = 0; page < opts.pages; page++) {
      const j: Json = hashtag
        ? await call(key, '/v1/tiktok/search/hashtag', { hashtag, cursor })
        : await call(key, '/v1/tiktok/search/keyword', { query, date_posted: tiktokWindow(opts.sinceDays), sort_by: 'most-liked', cursor });
      pagesRead += 1;
      const items: Json[] = Array.isArray(j.search_item_list) ? j.search_item_list.map((x: Json) => x?.aweme_info ?? x)
        : Array.isArray(j.aweme_list) ? j.aweme_list : [];
      out.push(...items.map(normalizeTikTok));
      cursor = j.cursor ?? null;
      if (!items.length || cursor === null || j.has_more === 0 || j.has_more === false) break;
    }
  } else {
    for (let page = 1; page <= Math.min(opts.pages, 11); page++) {
      const j: Json = await call(key, '/v2/instagram/reels/search', { query: query.replace(/^#/, ''), date_posted: instagramWindow(opts.sinceDays), page });
      pagesRead += 1;
      const items: Json[] = Array.isArray(j.reels) ? j.reels : [];
      out.push(...items.map(normalizeInstagram));
      if (!items.length) break;
    }
  }
  return { posts: keep(out), pagesRead };
}

export async function creatorProfile(key: string, platform: Platform, handle: string): Promise<CreatorProfile> {
  if (platform === 'tiktok') {
    const j = await call(key, '/v1/tiktok/profile', { handle });
    const u = j.user ?? {};
    const s = j.stats ?? j.statsV2 ?? {};
    return {
      handle: str(u.uniqueId) ?? handle, display_name: str(u.nickname),
      followers: num(s.followerCount), following: num(s.followingCount), posts_count: num(s.videoCount),
      avatar_url: str(u.avatarLarger) ?? str(u.avatarMedium) ?? str(u.avatarThumb), bio: str(u.signature),
    };
  }
  const j = await call(key, '/v1/instagram/profile', { handle });
  const u = j.data?.user ?? j.user ?? {};
  return {
    handle: str(u.username) ?? handle, display_name: str(u.full_name),
    followers: num(u.edge_followed_by?.count ?? u.follower_count), following: num(u.edge_follow?.count ?? u.following_count),
    posts_count: num(u.edge_owner_to_timeline_media?.count ?? u.media_count),
    avatar_url: str(u.profile_pic_url_hd) ?? str(u.profile_pic_url), bio: str(u.biography),
  };
}

/** A creator's recent posts, newest first; one provider credit per page. */
export async function creatorPosts(key: string, platform: Platform, handle: string, limit: number): Promise<ResearchPost[]> {
  const out: (ResearchPost | null)[] = [];
  let cursor: string | number | null = null;
  for (let page = 0; page < 5 && out.length < limit; page++) {
    if (platform === 'tiktok') {
      const j: Json = await call(key, '/v3/tiktok/profile/videos', { handle, sort_by: 'latest', include_pinned: false, max_cursor: cursor });
      const items: Json[] = Array.isArray(j.aweme_list) ? j.aweme_list : [];
      out.push(...items.map(normalizeTikTok));
      cursor = j.max_cursor ?? null;
      if (!items.length || cursor === null || !j.has_more) break;
    } else {
      const j: Json = await call(key, '/v1/instagram/user/reels', { handle, max_id: cursor });
      const items: Json[] = Array.isArray(j.items) ? j.items.map((x: Json) => x?.media ?? x) : [];
      out.push(...items.map(normalizeInstagram).map((p) => (p && !p.author_handle ? { ...p, author_handle: handle } : p)));
      cursor = j.paging_info?.max_id ?? null;
      if (!items.length || cursor === null || !j.paging_info?.more_available) break;
    }
  }
  return keep(out).slice(0, limit);
}

/** One post by URL. TikTok returns its native captions with the detail at no extra credit. */
export async function postDetail(key: string, platform: Platform, url: string): Promise<{ post: ResearchPost | null; transcript: string | null }> {
  if (platform === 'tiktok') {
    const j = await call(key, '/v2/tiktok/video', { url, get_transcript: true });
    return { post: normalizeTikTok(j.aweme_detail ?? j), transcript: vttToText(j.transcript) };
  }
  const j = await call(key, '/v1/instagram/post', { url });
  return { post: normalizeInstagram(j.data?.xdt_shortcode_media ?? j.data ?? j), transcript: null };
}

/** Spoken words of a post, or null when the provider has none. */
export async function postTranscript(key: string, platform: Platform, url: string): Promise<string | null> {
  if (platform === 'tiktok') {
    const j = await call(key, '/v1/tiktok/video/transcript', { url, use_ai_as_fallback: true });
    return vttToText(j.transcript);
  }
  const j = await call(key, '/v2/instagram/media/transcript', { url });
  const t = Array.isArray(j.transcripts) ? j.transcripts.map((x: Json) => str(x?.text)).filter(Boolean).join(' ') : str(j.transcript);
  return t ? t.replace(/\s+/g, ' ').trim() || null : null;
}

/** Comment text and likes only: no author is kept. */
export async function postComments(key: string, platform: Platform, url: string, limit: number): Promise<PublicComment[]> {
  const out: PublicComment[] = [];
  let cursor: string | number | null = null;
  for (let page = 0; page < 12 && out.length < limit; page++) {
    const j: Json = platform === 'tiktok'
      ? await call(key, '/v1/tiktok/video/comments', { url, cursor })
      : await call(key, '/v2/instagram/post/comments', { url, cursor });
    const items: Json[] = Array.isArray(j.comments) ? j.comments : [];
    for (const c of items) {
      const text = str(c?.text);
      if (text) out.push({ text: text.slice(0, 500), likes: num(c.digg_count ?? c.comment_like_count) });
    }
    cursor = j.cursor ?? null;
    if (!items.length || cursor === null || j.has_more === 0 || j.has_more === false) break;
  }
  return out.slice(0, limit);
}

/** Posts Instagram counts on a tag's topic page; null when it shows no count. One provider credit. */
export async function topicPostCount(key: string, tag: string): Promise<number | null> {
  try {
    return num((await call(key, '/v1/instagram/search/popular', { query: tag })).total_media_count);
  } catch (e) {
    if (e instanceof ProviderError && e.kind === 'not_found') return null;
    throw e;
  }
}
