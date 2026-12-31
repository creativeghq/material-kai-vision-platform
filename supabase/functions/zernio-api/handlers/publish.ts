/** Zernio Publish handler */

import { createClient } from '@supabase/supabase-js';
import { jsonResponse } from '../../_shared/http.ts';
import { corsHeaders } from '../../_shared/cors.ts';
import { authenticate, userHasWorkspaceCapability } from '../../_shared/auth.ts';
import { assertEntitled } from '../../_shared/entitlement.ts';
import { zernioApi, ensureZernioSecrets, fetchZernioAccount, ZernioApiError } from '../zernio.ts';
import { checkCopy, composePublishedText, loadCopyRules } from '../../_shared/copy-check.ts';
import { checkAccountIdentity } from '../../_shared/social-account-identity.ts';
import { markContentOutcome } from '../../_shared/content-outputs.ts';
import { videoCoverOf } from '../../_shared/creative-studio/videoScene.generated.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';


export async function handleZernioPublish(req: Request, body: any): Promise<Response> {
  const supabase = createClient(supabaseUrl, supabaseServiceKey);
  // env → platform_secrets, before any zernioApi() read.
  await ensureZernioSecrets(supabase);
  const auth = await authenticate(req);
  if (!auth.user) return jsonResponse({ success: false, error: 'Unauthorized' }, 401);

  const { post_id, social_account_id, action, scheduled_at, workspace_id } = body;

  if (!post_id || !social_account_id || !action) {
    return jsonResponse({ success: false, error: 'post_id, social_account_id, and action are required' }, 400);
  }

  if (action === 'schedule' && !scheduled_at) {
    return jsonResponse({ success: false, error: 'scheduled_at is required for schedule action' }, 400);
  }

  // Fetch post + account by id. This runs under the SERVICE-ROLE client (RLS bypassed), so we
  // must authorize the caller against the post's OWN workspace — never trust a caller-supplied
  // workspace_id (it was an optional filter, so omitting it let any user publish another tenant's
  // post through another tenant's connected account — IDOR).
  const { data: post, error: postErr } = await supabase
    .from('social_posts')
    .select('*')
    .eq('id', post_id)
    .single();
  if (postErr || !post) {
    return jsonResponse({ success: false, error: 'Post not found' }, 404);
  }

  const { data: account, error: accountErr } = await supabase
    .from('social_accounts')
    .select('zernio_account_id, platform, handle, workspace_id, platform_user_id')
    .eq('id', social_account_id)
    .single();
  if (accountErr || !account) {
    return jsonResponse({ success: false, error: 'Social account not found' }, 404);
  }

  // Authorization: the account must belong to the post's workspace, and the caller must be an
  // active member of that workspace.
  if (!post.workspace_id || account.workspace_id !== post.workspace_id) {
    return jsonResponse({ success: false, error: 'Post and social account are not in the same workspace' }, 403);
  }
  if (!(await userHasWorkspaceCapability(supabase, auth.user.id, post.workspace_id, 'marketing.seo'))) {
    return jsonResponse({ success: false, error: 'Post not found' }, 404);
  }

  // Publishing consumes the platform's Zernio subscription — paid module (#212).
  const ent = await assertEntitled(supabase, post.workspace_id, 'social-media');
  if (!ent.ok) return ent.response;

  // Zernio's idempotency key lapses after 5 minutes, so a sent post is refused here, not there.
  if (post.zernio_post_id && (post.status === 'published' || post.status === 'scheduled')) {
    return jsonResponse({
      success: false,
      error: `This post was already ${post.status === 'published' ? 'published' : 'scheduled'} through Zernio; sending it again would post it twice.`,
      zernio_post_id: post.zernio_post_id,
    }, 409);
  }

  let sent = false;
  try {
    // Build Zernio createPost payload (POST /v1/posts).
    const text = composePublishedText(post.caption ?? '', post.hashtags);
    const rules = await loadCopyRules(supabase, account.platform);
    if (rules.status === 'unavailable') {
      return jsonResponse({ success: false, error: 'The writing rules could not be read, so the post was not checked or sent. Try again shortly.' }, 503);
    }
    const hard = checkCopy({ text: post.caption ?? '', hashtags: post.hashtags, rules }).warnings
      .filter((w) => w.code === 'over_limit' || w.code === 'too_many_hashtags');
    if (hard.length) {
      return jsonResponse({ success: false, error: hard.map((w) => w.message).join(' ') }, 422);
    }

    let live: Record<string, unknown> | null;
    try {
      live = await fetchZernioAccount(account.zernio_account_id, { platform: account.platform });
    } catch (e) {
      console.error('[zernio-publish] account identity not read:', e);
      return jsonResponse({ success: false, error: 'The connected account could not be checked, so nothing was sent. Try again shortly.' }, 503);
    }
    const identity = checkAccountIdentity(account, live);
    if (!identity.ok) return jsonResponse({ success: false, code: 'wrong_account', error: identity.error }, 409);
    if (!account.platform_user_id && identity.platformUserId) {
      const { error: idErr } = await supabase.from('social_accounts').update({ platform_user_id: identity.platformUserId }).eq('id', social_account_id);
      if (idErr) console.error('[zernio-publish] account id not stored:', idErr.message);
    }

    const alts = (post.image_alts ?? {}) as Record<string, unknown>;
    const altOf = (key: string) => (typeof alts[key] === 'string' && (alts[key] as string).trim() ? { altText: (alts[key] as string).trim() } : {});
    // A private file's link expires, so `media_refs` is signed here, at the moment of sending; `image_urls` holds public ones.
    const mediaItems: Array<{ type: string; url: string; thumbnail?: string; instagramThumbnail?: string; altText?: string }> = [];
    const options: Record<string, unknown> = {};
    const mediaRefs = (post.metadata as Record<string, unknown> | null)?.media_refs;
    const freshlySigned = new Set<string>();
    if (Array.isArray(mediaRefs)) {
      // `metadata` is member-writable and this runs as the service role: only an id is accepted, and the
      // bucket and path come from that row in this post's own workspace.
      const photoIds = (mediaRefs as Array<{ kind?: string; id?: string }>)
        .filter((r) => r?.kind === 'property_photo' && typeof r?.id === 'string')
        .map((r) => r.id as string);

      if (photoIds.length) {
        const { data: photos, error: photoErr } = await supabase
          .from('property_photos')
          .select('id, storage_bucket, storage_path')
          .in('id', photoIds)
          .eq('workspace_id', post.workspace_id);
        if (photoErr) {
          return jsonResponse({ success: false, error: "Could not prepare the post's media." }, 503);
        }
        const byId = new Map((photos ?? []).map((r: Record<string, string>) => [r.id, r]));
        for (const id of photoIds) {
          const row = byId.get(id);
          // Not in this workspace, or deleted since the draft was made. Refuse rather than fall
          // through to the stale URL below: a post that goes out with a broken image is worse than
          // one the operator is told to retry, and falling through is what produced the first.
          if (!row?.storage_path) {
            return jsonResponse({
              success: false,
              error: "One of this post's images is no longer available. Re-attach it and try again.",
            }, 409);
          }
          const { data: signed, error: signErr } = await supabase.storage
            .from(row.storage_bucket || 'property-media')
            // Only has to outlive the provider's own fetch, seconds after this call.
            .createSignedUrl(row.storage_path, 3600);
          if (signErr || !signed?.signedUrl) {
            return jsonResponse({
              success: false,
              error: "Could not prepare the post's media. The file may have been removed.",
            }, 409);
          }
          mediaItems.push({ type: 'image', url: signed.signedUrl, ...altOf((post.image_urls as string[] | null)?.[photoIds.indexOf(id)] ?? '') });
          freshlySigned.add('image');
        }
      }
    }
    if (post.image_urls?.length && !freshlySigned.has('image')) {
      for (const url of post.image_urls as string[]) mediaItems.push({ type: 'image', url, ...altOf(url) });
    }
    if (post.video_url && !freshlySigned.has('video')) {
      const cover = videoCoverOf(post);
      mediaItems.push({ type: 'video', url: post.video_url, ...(cover ? { thumbnail: cover.url, instagramThumbnail: cover.url } : {}) });
      if (cover && account.platform === 'tiktok') options.videoCoverTimestampMs = cover.ms;
      if (cover && account.platform === 'pinterest') options.coverImageUrl = cover.url;
      if (account.platform === 'youtube' && post.video_title?.trim()) options.title = post.video_title.trim().slice(0, 100);
    }

    const payload: Record<string, unknown> = {
      content: text,
      platforms: [{ platform: account.platform, accountId: account.zernio_account_id, ...(Object.keys(options).length ? { platformSpecificData: options } : {}) }],
    };
    if (mediaItems.length) payload.mediaItems = mediaItems;

    if (action === 'publish_now') {
      payload.publishNow = true;
    } else {
      payload.scheduledFor = scheduled_at;
    }

    // Zernio: POST /v1/posts → { message, post: Post }
    //
    // x-request-id is Zernio's 5-minute idempotency key: a repeat with the same value returns
    // the ORIGINAL post instead of creating a second one. Key it on our post id + action so a
    // retried edge invocation (or a double-clicked Publish) cannot double-post, and so two
    // DIFFERENT posts never collide — Zernio's docs call out reusing one id across calls as
    // the common pitfall, since every later call then returns the first call's post.
    sent = true;
    const result = await zernioApi('POST', '/posts', payload, {
      headers: { 'x-request-id': `${post_id}:${action}` },
      timeoutMs: 45_000,
    });
    const zernioPost = result.post ?? result;
    const zernioPostId: string | undefined = zernioPost?._id;
    const platformTarget = (zernioPost?.platforms || [])[0] ?? {};
    const publishedUrl: string | undefined = platformTarget.platformPostUrl;

    // The post is already live/scheduled on Zernio (POST /posts succeeded above).
    // Persist the local status, but surface a failure to update so the caller knows
    // the local record is out of sync rather than getting a blind success:true.
    const { error: statusUpdateErr } = action === 'publish_now'
      ? await supabase.from('social_posts').update({
          status: 'published',
          published_at: new Date().toISOString(),
          social_account_id,
          zernio_post_id: zernioPostId,
          updated_at: new Date().toISOString(),
        }).eq('id', post_id)
      : await supabase.from('social_posts').update({
          status: 'scheduled',
          scheduled_at,
          social_account_id,
          zernio_post_id: zernioPostId,
          updated_at: new Date().toISOString(),
        }).eq('id', post_id);

    if (statusUpdateErr) {
      console.error('[zernio-publish] Post published to Zernio but local status update failed:', statusUpdateErr);
    }
    const drafted: unknown[] = Array.isArray(post.metadata?.all_captions) ? post.metadata.all_captions : [];
    const sentCaption = String(post.caption ?? '').trim();
    await markContentOutcome(supabase, { table: 'social_posts', id: post_id }, 'published',
      drafted.length ? !drafted.some((v: any) => String(v?.caption ?? '').trim() === sentCaption) : null);

    return jsonResponse({
      success: !statusUpdateErr,
      action,
      post_id,
      zernio_post_id: zernioPostId,
      platform: account.platform,
      handle: account.handle,
      published_url: publishedUrl,
      scheduled_at: action === 'schedule' ? scheduled_at : undefined,
      published_at: action === 'publish_now' ? new Date().toISOString() : undefined,
      ...(statusUpdateErr
        ? { warning: 'Published to Zernio but failed to update local post status', status_update_error: statusUpdateErr.message }
        : {}),
    }, statusUpdateErr ? 207 : 200);

  } catch (err) {
    console.error('[zernio-publish] Error:', err);
    // No reply, or a 5xx, after the POST went out: Zernio may have created the post.
    const unknown = sent && !(err instanceof ZernioApiError && err.status < 500);
    const now = new Date().toISOString();
    const priorMeta = (post.metadata && typeof post.metadata === 'object') ? post.metadata as Record<string, unknown> : {};
    const { error: markErr } = await supabase.from('social_posts').update({
      status: unknown ? 'outcome_unknown' : 'failed',
      metadata: unknown
        ? { ...priorMeta, error: String(err), outcome_unknown_at: now }
        : { ...priorMeta, error: String(err), failed_at: now },
    }).eq('id', post_id);
    if (markErr) console.error('[zernio-publish] Failed to record the publish outcome:', markErr);
    if (unknown) {
      return jsonResponse({
        success: false,
        outcome_unknown: true,
        error: 'Zernio did not confirm the post. It may have gone out; check the account before retrying. A retry within 5 minutes returns the original post rather than a second one.',
      }, 504);
    }
    return jsonResponse({ success: false, error: String(err) }, 500);
  }
}
