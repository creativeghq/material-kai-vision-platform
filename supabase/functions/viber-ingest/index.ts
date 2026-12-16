/** viber-ingest — a connected phone posts its owner's Viber notifications here. The device key is the only identity. */
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { jsonResponse as json } from '../_shared/http.ts';
import { serviceClient } from '../_shared/supabase-client.ts';
import { parseViberNotification, VIBER_MAX_BODY_BYTES } from '../_shared/viber-notification.ts';

const KEY = /^vbr_[0-9a-f]{48}$/;

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(withApiLogging('viber-ingest', async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
  const key = (req.headers.get('x-viber-key') ?? '').trim();
  if (!KEY.test(key)) throw new HttpError(401, 'Unknown device key');
  if (Number(req.headers.get('content-length') ?? 0) > VIBER_MAX_BODY_BYTES) throw new HttpError(413, 'Message too large');
  const raw = await req.text();
  if (raw.length > VIBER_MAX_BODY_BYTES) throw new HttpError(413, 'Message too large');
  const note = parseViberNotification(raw);
  if (!note) throw new HttpError(400, 'The body must be a "title:" line followed by a "text:" line');

  const { data, error } = await serviceClient().rpc('viber_ingest', {
    p_key_hash: await sha256Hex(key), p_title: note.title, p_text: note.text,
  });
  if (error) throw new HttpError(500, 'Could not store the message', error);
  if (data === 'unknown_device') throw new HttpError(401, 'Unknown device key');
  if (data === 'rate_limited') throw new HttpError(429, 'Too many messages, try again in a minute');
  return json({ ok: true, status: data });
}));
