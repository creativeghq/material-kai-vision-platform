// customer-account-login — a one-time sign-in code for a customer's account (#614).
//
// The code is minted by GoTrue (admin generateLink) and verified by GoTrue (verifyOtp on the client);
// this function only DELIVERS it, so the email says what we want it to say whatever the project's
// auth templates contain. The reply never reveals whether the address already has an account.
import { createClient } from '@supabase/supabase-js';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { escapeHtml } from '../_shared/html.ts';
import { getTrustedClientIp } from '../_shared/client-ip.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(withApiLogging('customer-account-login', async (req: Request) => {
  await bootstrapForFunction();
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');

  const body = (await req.json().catch(() => ({}))) as { email?: unknown; workspace_id?: unknown };
  const email = String(body.email ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) throw new HttpError(400, 'Enter a valid email address.');
  const requestedWorkspaceId = typeof body.workspace_id === 'string' && UUID_RE.test(body.workspace_id) ? body.workspace_id : null;

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const [emailKey, ipKey] = await Promise.all([sha256(`login:${email}`), sha256(`ip:${getTrustedClientIp(req)}`)]);
  const { data: allowed, error: quotaErr } = await db.rpc('consume_customer_login_code_quota', {
    p_email_key: emailKey, p_ip_key: ipKey,
  });
  if (quotaErr) throw new HttpError(503, 'We could not send a code just now. Please try again shortly.');
  if (allowed !== true) throw new HttpError(429, 'Too many codes requested. Please wait a while and try again.');

  // The body is anonymous: a workspace brands the email only when this address is its customer.
  let workspaceId: string | null = null;
  if (requestedWorkspaceId) {
    const { data: related, error: relErr } = await db.rpc('customer_email_in_workspace', {
      p_email: email, p_workspace_id: requestedWorkspaceId,
    });
    if (relErr) console.warn('[customer-account-login] relationship check failed:', relErr.message);
    if (related === true) workspaceId = requestedWorkspaceId;
  }

  const appUrl = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '');
  const redirectTo = `${appUrl}/portal${workspaceId ? `?ws=${workspaceId}` : ''}`;
  const { data: link, error: linkErr } = await db.auth.admin.generateLink({
    type: 'magiclink',
    email,
    options: { redirectTo, data: { customer_account: true } },
  });
  const code = link?.properties?.email_otp ?? null;
  const actionLink = link?.properties?.action_link ?? null;
  if (linkErr || !code) {
    console.warn('[customer-account-login] generateLink failed:', linkErr?.message);
    throw new HttpError(503, 'We could not send a code just now. Please try again shortly.');
  }

  let supplier: string | null = null;
  if (workspaceId) {
    const { data: fs } = await db.from('finance_settings').select('business_name').eq('workspace_id', workspaceId).maybeSingle();
    supplier = (fs?.business_name as string | null) ?? null;
  }

  const html = `
    <div style="font-family:'Open Sans',Arial,sans-serif;max-width:520px;margin:auto;color:#222">
      <h2 style="font-weight:600">Your sign-in code</h2>
      <p>Use this code to open your account${supplier ? ` with <strong>${escapeHtml(supplier)}</strong>` : ''}: your quotes, orders, invoices and statement.</p>
      <p style="font-size:30px;font-weight:700;letter-spacing:6px;margin:20px 0">${escapeHtml(code)}</p>
      ${actionLink ? `<p style="margin:18px 0"><a href="${escapeHtml(actionLink)}" style="display:inline-block;background:#7a1f5c;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:4px;font-weight:600">Sign in »</a></p>` : ''}
      <p style="color:#666;font-size:13px">The code works once and expires soon. If you did not ask for it, ignore this email.</p>
    </div>`;

  const { data: sent, error: sendErr } = await db.functions.invoke('email-api', {
    body: {
      action: 'send', to: email, subject: `${code} is your sign-in code`, html, fromName: supplier || 'MaterialsHub',
      emailType: 'transactional', tags: { feature: 'customer_account_login' },
      ...(workspaceId ? { attribution_workspace_id: workspaceId } : {}),
    },
  });
  if ((sent as { suppressed?: boolean } | null)?.suppressed) return json({ ok: true });
  if (sendErr || !(sent as { success?: boolean } | null)?.success) {
    console.warn('[customer-account-login] send failed:', sendErr?.message);
    throw new HttpError(502, 'We could not send the email just now. Please try again shortly.');
  }
  return json({ ok: true });
}));
