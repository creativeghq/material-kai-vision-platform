// auth-email-hook — Supabase Auth's Send Email hook: signup, magic link, invite, password reset.
import { createClient } from '@supabase/supabase-js';
import { withApiLogging, HttpError } from '../_shared/api-logger.ts';
import { resolveSecret } from '../_shared/secrets.ts';
import { resolveWorkspaceEmailSender } from '../_shared/email-sender.ts';
import { htmlToPlainText, wrapInLayout } from '../_shared/email-layout.ts';
import { buildAuthEmails, verifyStandardWebhook, type AuthEmail, type AuthEmailPayload } from '../_shared/auth-email.ts';

const FROM_NAME = 'MaterialsHub';

Deno.serve(withApiLogging('auth-email-hook', async (req: Request) => {
  if (req.method !== 'POST') throw new HttpError(405, 'POST only');
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const rawBody = await req.text();
  const secret = (await resolveSecret(db, 'AUTH_EMAIL_HOOK_SECRET')).value;
  if (!secret) throw new HttpError(503, 'AUTH_EMAIL_HOOK_SECRET is not configured');
  if (!(await verifyStandardWebhook(rawBody, req.headers, secret))) throw new HttpError(401, 'Invalid signature');

  let emails: AuthEmail[];
  try {
    emails = buildAuthEmails(JSON.parse(rawBody) as AuthEmailPayload, Deno.env.get('SUPABASE_URL')!);
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : 'Invalid payload');
  }

  const sender = await resolveWorkspaceEmailSender(db, null);
  if (!sender.apiKey || !sender.fromEmail) throw new HttpError(503, 'No platform email sender is configured');

  const eventId = req.headers.get('webhook-id')!;
  const rows = await Promise.all(emails.map(async (email, i) => {
    const html = wrapInLayout(email.html, {
      layoutHtml: sender.layoutHtml,
      kind: 'operator',
      brand: { ...sender.brand, senderName: FROM_NAME, senderEmail: sender.fromEmail },
      preheader: '',
    }).html;
    const res = await fetch(`${sender.apiBase}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sender.apiKey}`, 'Content-Type': 'application/json',
        'Idempotency-Key': `auth-${eventId}-${i}`,
      },
      body: JSON.stringify({
        from: `${FROM_NAME} <${sender.fromEmail}>`, to: [email.to], subject: email.subject,
        html, text: htmlToPlainText(email.html),
      }),
    });
    const data = await res.json().catch(() => ({})) as { id?: string; message?: string };
    const error = res.ok ? null : `${sender.providerLabel} ${res.status}: ${data.message ?? 'send refused'}`;
    return {
      from_email: sender.fromEmail, from_name: FROM_NAME, to_email: email.to, subject: email.subject,
      // No html_body: a logged reset link is a working login for anyone who can read the log.
      email_type: 'transactional', tags: { feature: 'auth_email' }, provider: sender.provider,
      status: error ? 'failed' : 'sent', sent_at: error ? null : new Date().toISOString(),
      message_id: data.id ?? null, error_message: error,
    };
  }));

  const { error: logErr } = await db.from('email_logs').insert(rows);
  if (logErr) console.warn('[auth-email-hook] email log not written:', logErr.message);
  const failed = rows.find((r) => r.error_message);
  if (failed) throw new HttpError(502, failed.error_message!);
  return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
}));
