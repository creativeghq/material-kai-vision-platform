/**
 * Inbound channel media: pulling it out of the provider and into our own storage.
 *
 * Shared because TWO callers need it and a second copy is how they drift:
 *   - zernio-webhook-handler, when a media message arrives live;
 *   - messaging-api `repair-attachments`, for rows filed before this path existed, which hold a
 *     provider link the browser cannot load and are stuck that way permanently otherwise.
 */
import { fetchZernioMediaUrl } from './zernio.ts';
import { fetchImageGuardedOrNull } from './fetch-image.ts';

/** Public bucket that holds inbound media filed BEFORE #485 I-3; read paths still honour it. */
export const INBOX_ATTACHMENT_BUCKET = 'generation-images';
/** Where every NEW inbound file lands — private, signed on read, like email attachments. */
export const INBOX_DOCUMENT_BUCKET = 'pdf-documents';

/** A customer's photo can be an ID card, so no inbound file goes to a public bucket. */
export function bucketForAttachment(_contentType: string): string {
  return INBOX_DOCUMENT_BUCKET;
}

/**
 * Pull inline media URLs into our own storage.
 *
 * The real payload carries `{ url: "https://zernio.com/api/v1/whatsapp/media/…", content_type:
 * "image" }`. Keeping that url is useless twice over: it needs the API bearer key, so the browser
 * gets a broken image, and it is the vendor's to expire. Both are fixed by holding the bytes.
 */
export async function materialiseInlineAttachments(
  supabase: any,
  threadId: string,
  atts: Array<Record<string, unknown>>,
): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (const [i, a] of atts.entries()) {
    const url = typeof a.url === 'string' ? a.url : '';
    // Already ours (a previous run stored it) or nothing to fetch — pass through untouched.
    if (!url || a.storage_object_path) { out.push(a); continue; }

    const got = await fetchZernioMediaUrl(url);
    if (!got || !got.bytes.byteLength) {
      // Keep the entry so the message still shows SOMETHING was sent, and mark why it is not
      // openable — a silently dropped attachment is the failure this whole path exists to end.
      out.push({ ...a, fetch_failed: true, ...(got?.tooLarge ? { too_large: true } : {}) });
      continue;
    }

    // Prefer the server's content type over the payload's: the payload says "image", the response
    // says "image/jpeg", and only one of those tells a browser what to do.
    const contentType = got.contentType && got.contentType !== 'application/octet-stream'
      ? got.contentType
      : normalizeMediaType(String(a.content_type ?? ''));
    const ext = extensionFor(contentType, got.fileName);
    const base = got.fileName || (typeof a.name === 'string' && a.name ? a.name : `attachment-${i + 1}${ext}`);
    const safeName = base.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `inbox/${threadId}/${crypto.randomUUID()}-${safeName}`;
    const bucket = bucketForAttachment(contentType);

    const { error } = await supabase.storage
      .from(bucket)
      .upload(path, got.bytes, { contentType, upsert: false });
    if (error) {
      console.error('[zernio-webhook] inline attachment upload failed:', error.message);
      out.push({ ...a, fetch_failed: true });
      continue;
    }

    out.push({
      storage_bucket: bucket,
      storage_object_path: path,
      name: base,
      content_type: contentType,
      size: got.bytes.byteLength,
    });
  }
  return out;
}

/**
 * `"image"` is not a MIME type, and `startsWith('image/')` says so.
 *
 * The payload's `content_type` is a bare family — image, video, audio, document, sticker. Every
 * renderer in this codebase tests `startsWith('image/')`, so a bare `"image"` fell through to the
 * generic-file branch and the operator got a paperclip labelled "attachment" instead of a photo.
 */
export function normalizeMediaType(raw: string): string {
  const t = raw.trim().toLowerCase();
  if (!t) return 'application/octet-stream';
  if (t.includes('/')) return t;                    // already a MIME type
  const family: Record<string, string> = {
    image: 'image/jpeg',
    photo: 'image/jpeg',
    sticker: 'image/webp',
    video: 'video/mp4',
    audio: 'audio/ogg',
    voice: 'audio/ogg',
    ptt: 'audio/ogg',
    document: 'application/pdf',
    file: 'application/octet-stream',
  };
  return family[t] ?? 'application/octet-stream';
}

/** A file extension for a name that has none, so the browser and our renderer both know what it is. */
export function extensionFor(contentType: string, fileName?: string): string {
  if (fileName && /\.[a-z0-9]{2,5}$/i.test(fileName)) return '';
  const ct = contentType.split(';')[0].trim().toLowerCase();
  const map: Record<string, string> = {
    'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif',
    'image/webp': '.webp', 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'audio/ogg': '.ogg',
    'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'text/vcard': '.vcf',
    'application/msword': '.doc', 'application/vnd.ms-excel': '.xls',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  };
  return map[ct] ?? '';
}

/**
 * The part of a CDN image url that identifies the IMAGE, for "have we already got this one?".
 *
 * Meta signs a profile picture url with an expiring token in the query string, so two fetches
 * of the same unchanged photo return two different urls. Comparing them whole answers "it
 * changed" every time — which is how one 26KB photo became four identical copies in storage.
 * Anything unparseable compares as itself, so a malformed url re-downloads rather than
 * silently matching something else.
 */
export function stableImageKey(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null;
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
}


async function shortHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest).slice(0, 8)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function isAlreadyExists(error: { message?: string; statusCode?: string | number }): boolean {
  return String(error.statusCode ?? '') === '409' || /already exists|duplicate/i.test(String(error.message ?? ''));
}

/** Store a counterparty's profile picture on their thread. */
export async function storeParticipantPicture(
  supabase: any,
  threadId: string,
  pictureUrl: string,
  name: string,
): Promise<boolean> {
  try {
    const img = await fetchImageGuardedOrNull(pictureUrl);
    let avatarPath: string | null = null;
    if (img) {
      // Keyed on the picture, not a fresh uuid: the same face re-arriving is "already stored".
      const key = await shortHash(stableImageKey(pictureUrl) ?? pictureUrl);
      const path = `inbox/${threadId}/profile/avatar-${key}${extensionFor(img.mimeType) || '.jpg'}`;
      const { error } = await supabase.storage
        .from(INBOX_DOCUMENT_BUCKET)
        .upload(path, img.bytes, { contentType: img.mimeType, upsert: false });
      if (error && !isAlreadyExists(error)) {
        console.warn('[inbox-media] participant picture upload failed:', error.message);
      } else avatarPath = path;
    }
    // MERGE, not assign: `wa_profile` also carries the display name, and a whole-column write
    // would drop it. PostgREST `.update({metadata})` replaces the column outright.
    const { data: row } = await supabase
      .from('inbox_threads').select('metadata').eq('id', threadId).maybeSingle();
    const known = ((row?.metadata as Record<string, unknown> | undefined)?.wa_profile ?? {}) as Record<string, unknown>;
    await supabase.rpc('inbox_thread_merge_metadata', {
      p_thread_id: threadId,
      p_patch: {
        wa_profile: {
          ...known,
          name: name || (known.name as string | undefined) || null,
          // Kept so the next pass can tell "same picture" from "they changed it" without
          // downloading anything. Cleared bytes with a live source would re-download forever.
          avatar_source: avatarPath ? pictureUrl : null,
          avatar_bucket: avatarPath ? INBOX_DOCUMENT_BUCKET : null,
          avatar_path: avatarPath,
        },
        wa_profile_checked_at: new Date().toISOString(),
        wa_profile_found: true,
      },
    });
    return avatarPath !== null;
  } catch (err) {
    console.warn('[inbox-media] participant picture failed:', err instanceof Error ? err.message : String(err));
    return false;
  }
}


/** OUR OWN number's WhatsApp Business photo — the one customers see beside our messages. */
export async function fetchOwnBusinessAvatar(
  supabase: any,
  accountId: string,
  knownCfg: Record<string, unknown>,
  zernioApiFn: (method: string, path: string) => Promise<any>,
): Promise<{
  profile: Record<string, unknown> | null;
  fragment: Record<string, unknown>;
  error: string | null;
}> {
  let profile: Record<string, unknown> | null = null;
  try {
    const bp = await zernioApiFn('GET', `/whatsapp/business-profile?accountId=${encodeURIComponent(accountId)}`);
    profile = (bp?.businessProfile ?? bp?.data ?? null) as Record<string, unknown> | null;
  } catch (err) {
    // Enrichment. A transient failure must never fail the sync that keeps the channel connected.
    return { profile: null, fragment: {}, error: err instanceof Error ? err.message : String(err) };
  }
  if (!profile) return { profile: null, fragment: {}, error: 'no business profile returned' };

  const picUrl = typeof profile.profilePictureUrl === 'string' ? profile.profilePictureUrl : '';
  let avatarPath = typeof knownCfg.avatar_path === 'string' ? knownCfg.avatar_path : null;
  let error: string | null = null;

  // Meta's CDN link expires, so the BYTES are held rather than the url — the same rule as inbox
  // media. Compared on the path ALONE: the link carries an expiring token, so the full url is
  // different on every single fetch and "re-download only when it changed" re-downloaded always.
  if (picUrl && (stableImageKey(knownCfg.avatar_source) !== stableImageKey(picUrl) || !avatarPath)) {
    const img = await fetchImageGuardedOrNull(picUrl);
    if (img) {
      // Keyed on the picture: the bucket refuses an overwrite, and only the current path is claimed.
      const key = await shortHash(stableImageKey(picUrl) ?? picUrl);
      const path = `inbox/channel/${accountId}/profile-${key}.jpg`;
      const { error: upErr } = await supabase.storage
        .from(INBOX_ATTACHMENT_BUCKET)
        .upload(path, img.bytes, { contentType: img.mimeType, upsert: false });
      if (upErr && !isAlreadyExists(upErr)) error = upErr.message;
      else avatarPath = path;
    } else {
      error = 'the profile photo could not be downloaded';
    }
  } else if (!picUrl) {
    error = 'no profile picture is set on this WhatsApp Business number';
  }

  return {
    profile,
    fragment: {
      business_profile: profile,
      // Only recorded next to real bytes: a source with no path would read as "already done" and
      // the retry would never happen.
      avatar_source: avatarPath ? picUrl : null,
      avatar_bucket: avatarPath ? INBOX_ATTACHMENT_BUCKET : null,
      avatar_path: avatarPath,
    },
    error,
  };
}
