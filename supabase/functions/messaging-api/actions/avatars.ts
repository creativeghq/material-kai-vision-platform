// deno-lint-ignore-file no-explicit-any
/** Profile photos: ours, the customers', and the drawn characters used when there is none. */
import { countOf } from '../../_shared/countOf.generated.ts';
import { jsonResponse } from '../../_shared/http.ts';
import { generateImageWithGemini } from '../../_shared/ai-client.ts';
import { storeParticipantPicture, fetchOwnBusinessAvatar } from '../../_shared/inbox-media.ts';
import { CAST, castThumbPath } from '../../_shared/characterAvatar.generated.ts';
import { isAdminAccess } from '../../_shared/auth.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { zernioApi } from '../../_shared/zernio.ts';
import type { Action } from '../lib/context.ts';

export const generateAvatarCast: Action = async ({ supabaseClient, auth, requestBody }) => {
  if (!isAdminAccess(auth)) throw new HttpError(404, 'Not found');

  const count = Math.min(Math.max(Number(requestBody.count) || 12, 1), 48);
  const startIndex = Math.max(Number(requestBody.startIndex) || 0, 0);
  const basePrompt = typeof requestBody.prompt === 'string' && requestBody.prompt.trim()
    ? requestBody.prompt.trim()
    : 'A friendly 3D cartoon avatar of a single human head and shoulders, rendered in a '
      + 'glossy soft-plastic style with smooth rounded forms, large expressive eyes, warm '
      + 'subsurface skin shading and soft studio lighting. Head centred and facing forward, '
      + 'gentle smile, clean flat pure-white background, no text, no watermark, no border.';

  const DEFAULT_VARIATIONS = CAST.map((c) => c.look);
  const variations: string[] = Array.isArray(requestBody.variations) && requestBody.variations.length
    ? requestBody.variations.map((v: unknown) => String(v))
    : DEFAULT_VARIATIONS;

  const made: Array<{ slot: number; path: string }> = [];
  const errors: string[] = [];

  for (let i = 0; i < count; i++) {
    const slot = startIndex + i;
    const variation = variations[slot % variations.length];
    const prompt = `${basePrompt} The character is a ${variation}.`;
    try {
      const img = await generateImageWithGemini(prompt, {
        aspectRatio: '1:1',
        task: 'inbox_avatar_cast',
      });
      const bytes = Uint8Array.from(atob(img.base64), (c) => c.charCodeAt(0));
      // A FIXED path per slot, so re-running replaces a character rather than growing the
      // cast — otherwise every iteration on the prompt leaves the rejects behind and the
      // assignment picks them up.
      const path = `avatars/cast/${String(slot).padStart(3, '0')}.png`;
      const { error: upErr } = await supabaseClient.storage
        .from('generation-images')
        .upload(path, bytes, { contentType: img.mimeType || 'image/png', upsert: true });
      if (upErr) { errors.push(`${slot}: ${upErr.message}`); continue; }
      const small = await fetch(
        `${Deno.env.get('SUPABASE_URL')}/storage/v1/render/image/public/generation-images/${path}?width=128&height=128&resize=cover&quality=80&v=${Date.now()}`,
        { headers: { Accept: 'image/webp' } },
      );
      const { error: smallErr } = small.ok
        ? await supabaseClient.storage.from('generation-images')
          .upload(castThumbPath(slot), await small.arrayBuffer(), { contentType: 'image/webp', upsert: true })
        : { error: { message: `small copy: HTTP ${small.status}` } };
      if (smallErr) { errors.push(`${slot}: ${smallErr.message}`); continue; }
      made.push({ slot, path });
    } catch (err) {
      errors.push(`${slot}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return jsonResponse({
    success: true,
    generated: made.length,
    requested: count,
    cast: made,
    bucket: 'generation-images',
    message: made.length === count
      ? `${countOf(made.length, 'character')} rendered into avatars/cast/.`
      : `${made.length} of ${count} rendered — the rest failed, see errors.`,
    errors: errors.slice(0, 10),
  });
};

export const syncAvatars: Action = async ({ supabaseClient, requestBody, requireWorkspace, requireMessaging }) => {
  const { workspaceId, threadId: onlyThreadId, force } = requestBody;
  const wsId = await requireWorkspace(workspaceId);
  await requireMessaging(wsId);

  const { data: channels } = await supabaseClient
    .from('messaging_channels')
    .select('id, config, zernio_account_id')
    .eq('workspace_id', wsId)
    .eq('channel_type', 'whatsapp')
    .not('zernio_account_id', 'is', null);

  const chans = (channels ?? []) as Array<{ id: string; config: Record<string, unknown>; zernio_account_id: string }>;
  if (!chans.length) {
    return jsonResponse({
      success: true, conversations: 0, with_picture: 0, stored: 0, own_avatar: false,
      message: 'No connected WhatsApp number in this workspace.',
    });
  }

  const THROTTLE_MS = 24 * 60 * 60 * 1000;
  if (!force && !onlyThreadId) {
    const stamps = chans
      .map((c) => (c.config ?? {}).avatars_checked_at)
      .filter((v): v is string => typeof v === 'string');
    const freshest = stamps.length ? Math.max(...stamps.map((v) => Date.parse(v) || 0)) : 0;
    if (freshest && Date.now() - freshest < THROTTLE_MS) {
      return jsonResponse({
        success: true,
        skipped: true,
        conversations: 0, with_picture: 0, stored: 0, own_avatar: false,
        checked_at: new Date(freshest).toISOString(),
        message: 'Profile photos were already checked in the last 24 hours. Re-run with force to check again.',
      });
    }
  }

  let tq = supabaseClient
    .from('inbox_threads')
    .select('id, metadata')
    .eq('workspace_id', wsId)
    .eq('channel', 'whatsapp');
  if (onlyThreadId) tq = tq.eq('id', String(onlyThreadId));
  const { data: threadRows, error: tErr } = await tq;
  if (tErr) throw new HttpError(500, `Could not read threads: ${tErr.message}`);

  type AvatarTarget = { id: string; avatarSource: string | null; hasPhoto: boolean; name: string };
  const byConversation = new Map<string, AvatarTarget>();
  const byPhone = new Map<string, AvatarTarget>();
  for (const t of (threadRows ?? []) as Array<{ id: string; metadata: Record<string, unknown> }>) {
    const meta = (t.metadata ?? {}) as Record<string, unknown>;
    const prof = (meta.wa_profile ?? {}) as Record<string, unknown>;
    const target: AvatarTarget = {
      id: t.id,
      // Present AND already downloaded. A source recorded next to a null path means the last
      // download failed, so that one is retried rather than counted as done.
      avatarSource: (typeof prof.avatar_source === 'string' && typeof prof.avatar_path === 'string')
        ? prof.avatar_source : null,
      hasPhoto: typeof prof.avatar_path === 'string',
      name: typeof prof.name === 'string' ? prof.name : '',
    };
    const convId = typeof meta.zernio_conversation_id === 'string' ? meta.zernio_conversation_id : '';
    if (convId) byConversation.set(convId, target);
    const phone = typeof meta.contact_phone === 'string' ? meta.contact_phone.replace(/\D/g, '') : '';
    if (phone) byPhone.set(phone, target);
  }


  let conversations = 0;
  let withPicture = 0;
  let stored = 0;
  let contactsScanned = 0;
  let contactsWithAvatar = 0;
  let fromContacts = 0;
  let ownAvatar = false;
  const errors: string[] = [];

  for (const chan of chans) {
    const accountId = chan.zernio_account_id;

    // ── our own number's photo (a business profile, not a conversation) ──
    const knownCfg = (chan.config ?? {}) as Record<string, unknown>;
    const own = await fetchOwnBusinessAvatar(supabaseClient, accountId, knownCfg, zernioApi);
    if (own.error) errors.push(`own avatar: ${own.error}`);
    if (own.fragment.avatar_path) {
      const { error: cfgErr } = await supabaseClient.from('messaging_channels').update({
        config: { ...knownCfg, ...own.fragment },
        updated_at: new Date().toISOString(),
      }).eq('id', chan.id);
      if (cfgErr) errors.push(`own avatar: ${cfgErr.message}`);
      else ownAvatar = true;
    }

    // ── every counterparty ──
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      if (pages >= 20) { errors.push(`${accountId}: stopped at 20 pages — run again to continue`); break; }
      const qs = new URLSearchParams({ accountId, limit: '100' });
      if (cursor) qs.set('cursor', cursor);

      let page: any;
      try {
        page = await zernioApi('GET', `/inbox/conversations?${qs.toString()}`);
      } catch (err) {
        errors.push(`${accountId}: ${err instanceof Error ? err.message : String(err)}`);
        break;
      }

      const items = (page?.data ?? page?.conversations ?? []) as Array<Record<string, any>>;
      for (const conv of items) {
        conversations++;
        const convId = typeof conv.id === 'string' ? conv.id : '';
        const pic = typeof conv.participantPicture === 'string' ? conv.participantPicture : '';
        if (!pic) continue;
        withPicture++;
        const target = convId ? byConversation.get(convId) : undefined;
        if (!target) continue;                      // a conversation we never imported
        if (target.avatarSource === pic) continue;  // the same photo, already held
        const ok = await storeParticipantPicture(
          supabaseClient, target.id, pic,
          typeof conv.participantName === 'string' ? conv.participantName : '',
        );
        if (ok) { stored++; target.hasPhoto = true; }
      }

      cursor = page?.nextCursor ?? page?.cursor ?? undefined;
      pages++;
      if (!cursor || !items.length) break;
    }

    // ── second source: Zernio's own contact records ──
    if (Array.from(byPhone.values()).some((t) => !t.hasPhoto)) {
      let skip = 0;
      for (let cpage = 0; cpage < 10; cpage++) {
        let cres: any;
        try {
          const cqs = new URLSearchParams({
            accountId, platform: 'whatsapp', limit: '200', skip: String(skip),
          });
          cres = await zernioApi('GET', `/contacts?${cqs.toString()}`);
        } catch (err) {
          errors.push(`contacts: ${err instanceof Error ? err.message : String(err)}`);
          break;
        }
        const cItems = (cres?.contacts ?? cres?.data ?? []) as Array<Record<string, any>>;
        if (!cItems.length) break;
        for (const c of cItems) {
          contactsScanned++;
          const avatar = typeof c.avatarUrl === 'string' ? c.avatarUrl : '';
          if (!avatar) continue;
          contactsWithAvatar++;
          const digits = String(c.platformIdentifier ?? c.displayIdentifier ?? '').replace(/\D/g, '');
          if (!digits) continue;
          const target = byPhone.get(digits);
          if (!target || target.hasPhoto || target.avatarSource === avatar) continue;
          const ok = await storeParticipantPicture(
            supabaseClient, target.id, avatar,
            typeof c.name === 'string' ? c.name : target.name,
          );
          if (ok) { fromContacts++; target.hasPhoto = true; }
        }
        if (cItems.length < 200) break;
        skip += 200;
      }
    }
  }

  // Stamped whatever the outcome: "we asked and there were none" is exactly the answer the
  // throttle exists to avoid re-buying, and only stamping on success would mean the empty
  // case — the common one — never throttles at all.
  for (const chan of chans) {
    // RE-READ before merging. `fetchOwnBusinessAvatar` may have written this same config
    // earlier in this run, and `chan.config` is the value from before that write — spreading
    // the stale copy would erase the avatar path we just stored, on the one channel whose
    // photo actually exists.
    const { data: fresh } = await supabaseClient
      .from('messaging_channels').select('config').eq('id', chan.id).maybeSingle();
    const cfg = ((fresh as { config?: Record<string, unknown> } | null)?.config
      ?? chan.config ?? {}) as Record<string, unknown>;
    const { error: stampErr } = await supabaseClient.from('messaging_channels').update({
      config: { ...cfg, avatars_checked_at: new Date().toISOString() },
      updated_at: new Date().toISOString(),
    }).eq('id', chan.id);
    if (stampErr) errors.push(`stamp: ${stampErr.message}`);
  }

  return jsonResponse({
    success: true,
    conversations,
    with_picture: withPicture,
    contacts_scanned: contactsScanned,
    contacts_with_avatar: contactsWithAvatar,
    from_contacts: fromContacts,
    stored,
    own_avatar: ownAvatar,
    message: conversations === 0
      ? 'Zernio returned no conversations for this number.'
      : (stored + fromContacts) > 0
        ? `${countOf(stored + fromContacts, 'profile photo')} downloaded (${stored} from conversations, ${fromContacts} from contact records).`
        : (withPicture + contactsWithAvatar) === 0
          ? `${countOf(conversations, 'conversation')} and ${countOf(contactsScanned, 'contact record')} checked — neither source carries a photo. WhatsApp does not hand a customer's profile picture to a business unless that contact has made it public.`
          : `${countOf(withPicture + contactsWithAvatar, 'photo is', 'photos are')} available and every one was already stored.`,
    errors: errors.slice(0, 10),
  });
};
