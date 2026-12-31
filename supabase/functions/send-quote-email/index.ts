/** send-quote-email */
import { createClient } from '@supabase/supabase-js';
import { emailRefusal } from '../_shared/email-refusal.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { authenticate } from '../_shared/auth.ts';
import { escapeHtml } from '../_shared/html.ts';
import { emailButton, emailCards, emailHero, emailNext, emailNote, emailSteps, emailThanks } from '../_shared/email-parts.ts';
import { emailDate, emailLinesHtml, loadEmailLines } from '../_shared/document-email-lines.ts';
import { formatMoney } from '../_shared/money.ts';
import { emitFlowEvent } from '../_shared/flow-events.ts';
import { resolveDocumentEmailTemplate, withAllVars } from '../_shared/document-email-template.ts';
import { customerAccountUrl, customerQuickLinksHtml } from '../_shared/customer-account-link.ts';
import { downloadQuoteDocument, resolveQuoteDocuments, type ResolvedQuoteDoc } from '../_shared/quote-documents.ts';
import { bytesToBase64 } from '../_shared/mail-mime.ts';

// Resend caps a message at 40MB after base64; stay well under it and link the rest.
const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const PUBLIC_APP_URL = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '');

interface Body {
  quote_id: string;
  to?: string;
  message?: string;
}

Deno.serve(withApiLogging('send-quote-email', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ success: false, error: 'Method not allowed' }, 405);

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  const auth = await authenticate(req);
  const internal = auth.success && auth.level === 'secret'; // an operator automation, which has no person
  if (!auth.success || (!internal && !auth.userId)) return json({ success: false, error: auth.error || 'Invalid session' }, 401);
  const userId = auth.userId;
  const keyWs = auth.apiKey?.workspace_id;

  let isAdmin = internal;
  if (userId) try {
    const { data: prof } = await supabase
      .from('user_profiles')
      .select('roles!user_profiles_role_id_fkey(name)')
      .eq('user_id', userId)
      .maybeSingle();
    isAdmin = (prof as any)?.roles?.name === 'admin';
  } catch (err) {
    return json({ success: false, error: err instanceof Error ? err.message : 'Auth failed' }, 401);
  }

  let body: Body;
  try {
    body = await req.json();
  } catch {
    return json({ success: false, error: 'Invalid JSON' }, 400);
  }
  if (!body.quote_id) return json({ success: false, error: 'quote_id required' }, 400);

  // --- Load quote + authorize ---
  const { data: quote, error: qErr } = await supabase
    .from('quotes')
    .select('id, user_id, workspace_id, name, quote_number, status, currency, subtotal, vat_amount, grand_total, expires_at, public_share_enabled, public_share_token, customer_company_id, customer_contact_id')
    .eq('id', body.quote_id)
    .single();
  if (qErr || !quote || (keyWs && quote.workspace_id !== keyWs)) return json({ success: false, error: 'Quote not found' }, 404);
  if (!(isAdmin || quote.user_id === userId)) {
    return json({ success: false, error: 'Not authorized for this quote' }, 403);
  }

  // Emailing a quote IS sending it, so the custom-field before_send gate applies here too.
  const { data: missing, error: gateErr } = await supabase.rpc('custom_fields_gate_missing', {
    p_record_type: 'quote', p_record_id: quote.id, p_gate: 'before_send',
  });
  if (gateErr) return json({ success: false, error: `Could not check the required fields, so the email was not sent (${gateErr.message}).` }, 500);
  if (Array.isArray(missing) && missing.length > 0) {
    return json({ success: false, code: 'custom_fields_required', missing, error: `Fill in the required fields before sending: ${missing.join(', ')}.` }, 422);
  }

  // --- Resolve recipient (explicit > customer > owner) ---
  let recipient = (body.to || '').trim();
  let recipientName: string | null = null;
  if (!recipient && quote.customer_company_id) {
    const { data: c } = await supabase
      .from('crm_companies').select('name, email').eq('id', quote.customer_company_id).maybeSingle();
    recipient = c?.email || '';
    recipientName = c?.name ?? null;
  }
  if (!recipient && quote.customer_contact_id) {
    const { data: c } = await supabase
      .from('crm_contacts').select('name, email').eq('id', quote.customer_contact_id).maybeSingle();
    recipient = c?.email || '';
    recipientName = c?.name ?? null;
  }
  if (!recipient) {
    const { data: owner } = await supabase
      .from('user_profiles').select('email, full_name').eq('user_id', quote.user_id).maybeSingle();
    recipient = owner?.email || '';
    recipientName = recipientName || owner?.full_name || null;
  }
  if (!recipient || !/.+@.+\..+/.test(recipient)) {
    return json({ success: false, error: 'No valid recipient email found. Pass one explicitly.' }, 422);
  }

  // --- Ensure a public share link exists ---
  let token = quote.public_share_token as string | null;
  if (!quote.public_share_enabled || !token) {
    token = token || crypto.randomUUID();
    const { error: shareErr } = await supabase
      .from('quotes')
      .update({
        public_share_enabled: true,
        public_share_token: token,
        public_share_created_at: quote.public_share_token ? undefined : new Date().toISOString(),
      })
      .eq('id', quote.id);
    if (shareErr) {
      // Abort before emailing — otherwise the email would carry a /q/{token} link that
      // never resolves because the token was never persisted/enabled.
      console.error('Failed to persist quote share token:', shareErr);
      return json({ success: false, error: 'Failed to enable share link; email not sent.' }, 500);
    }
  }
  const viewUrl = `${PUBLIC_APP_URL}/q/${token}`;
  const accountUrl = customerAccountUrl(recipient, quote.workspace_id);

  // The quote's documents (workspace defaults such as the supply agreement + this quote's own) travel
  // with it. One that cannot be prepared stops the send: a quote must not go out without its terms.
  let docs: ResolvedQuoteDoc[];
  try {
    docs = await resolveQuoteDocuments(supabase, quote.id, { clientOnly: true, signSeconds: 60 * 60 });
  } catch (err) {
    return json({ success: false, error: `Could not load the quote's documents, so the email was not sent (${err instanceof Error ? err.message : String(err)}).` }, 500);
  }
  const attachments: Array<{ filename: string; content: string }> = [];
  const linkedOnly: string[] = [];
  let attachedBytes = 0;
  for (const d of docs) {
    const bytes = d.error ? null : await downloadQuoteDocument(supabase, d);
    if (!bytes) {
      return json({ success: false, code: 'quote_document_unavailable', error: `"${d.title}" could not be prepared, so the email was not sent${d.error ? ` (${d.error})` : ''}.` }, 502);
    }
    if (attachedBytes + bytes.length > MAX_ATTACHMENT_BYTES) { linkedOnly.push(d.title); continue; }
    attachedBytes += bytes.length;
    attachments.push({ filename: d.file_name, content: bytesToBase64(bytes) });
  }

  // --- Compose + dispatch ---
  const title = quote.name || `Quote ${quote.quote_number || ''}`.trim() || 'Your quote';
  const total = quote.grand_total != null
    ? formatMoney(Number(quote.grand_total), quote.currency || 'EUR')
    : null;
  const subject = `${title}${quote.quote_number ? ` (${quote.quote_number})` : ''}`;
  const { data: qfs } = quote.workspace_id
    ? await supabase.from('finance_settings').select('business_name').eq('workspace_id', quote.workspace_id).maybeSingle()
    : { data: null };
  const sender = (qfs as { business_name?: string } | null)?.business_name || 'our team';
  const itemsHtml = emailLinesHtml(await loadEmailLines(supabase, 'quote', quote.id), quote.currency || 'EUR',
    quote.grand_total == null ? undefined : { net: quote.subtotal, vat: quote.vat_amount, total: Number(quote.grand_total) });
  const html = buildHtml({
    title,
    sender,
    itemsHtml,
    accepted: quote.status === 'accepted',
    quoteNumber: quote.quote_number,
    total,
    expiresAt: quote.expires_at,
    message: body.message?.trim() || '',
    recipientName,
    viewUrl,
    accountUrl,
    attached: docs.filter((d) => !linkedOnly.includes(d.title)).map((d) => d.title),
    linkedOnly,
  });

  // Optional per-workspace override of the body. Null (the default) sends the built-in HTML
  // above unchanged. The share link is minted BEFORE this either way, so a template can address
  // `{{view_url}}` — and the assignment guard refuses a quote template that omits it, because a
  // quote email whose only job is to open the quote is useless without the link.
  const templateSlug = await resolveDocumentEmailTemplate(supabase, quote.workspace_id, 'quote');
  const templateVars = templateSlug
    ? withAllVars('quote', {
        quote_title: title,
        quote_number: quote.quote_number,
        customer_name: recipientName,
        sender_name: sender,
        total,
        currency: quote.currency || 'EUR',
        expires_at: quote.expires_at,
        view_url: viewUrl,
        account_url: accountUrl,
        message: body.message?.trim() || '',
      })
    : undefined;

  try {
    const { data: dispatch, error: dErr } = await supabase.functions.invoke('email-api', {
      body: {
        action: 'send',
        to: recipient,
        subject,
        html,
        previewText: `Thank you for asking us. ${total ? `${total}, ` : ''}ready for you to look at.`,
        ...(templateSlug ? { templateSlug, variables: templateVars } : {}),
        emailType: 'transactional',
        ...(attachments.length ? { attachments } : {}),
        tags: { feature: 'quotes', quote_id: quote.id },
        workspace_id: quote.workspace_id ?? undefined,
        // A quote is tenant business mail to the tenant's customer — it MUST go from the
        // workspace's own BYOK Resend, never the shared platform domain. email-api 503s
        // (code=workspace_sender_required) when the workspace hasn't configured its sender;
        // the operator's root workspace is exempt (sends from the platform default).
        requireWorkspaceSender: true,
      },
    });
    const refused = await emailRefusal(dispatch, dErr);
    if (refused) return json({ success: false, code: refused.code, error: refused.error }, refused.status);
  } catch (err) {
    return json({ success: false, error: err instanceof Error ? err.message : 'send failed' }, 500);
  }

  // Flows — a quote was emailed to its customer (enables "3 days after sending, follow up"
  // style automations). Best-effort; never affect the send result.
  try {
    await emitFlowEvent('quote_sent', {
      type: 'quote_sent',
      workspace_id: quote.workspace_id ?? null,
      user_id: quote.user_id,
      quote_id: quote.id,
      quote_number: quote.quote_number ?? null,
      quote_name: quote.name ?? null,
      grand_total: quote.grand_total ?? null,
      currency: quote.currency ?? null,
      customer_email: recipient,
      customer_name: recipientName,
      view_url: viewUrl,
      title: `Quote sent: ${quote.quote_number || quote.name || quote.id}`,
      body: `Quote ${quote.quote_number || quote.name || ''} was emailed to ${recipientName || recipient}.`,
      action_url: `/quotes/${quote.id}`,
    });
  } catch { /* best-effort */ }

  return json({ success: true, sent_to: recipient, view_url: viewUrl, attached: attachments.map((a) => a.filename), linked_only: linkedOnly });
}));

function buildHtml(p: {
  title: string;
  sender: string;
  itemsHtml: string;
  accepted: boolean;
  quoteNumber?: string | null;
  total: string | null;
  expiresAt?: string | null;
  message: string;
  recipientName: string | null;
  viewUrl: string;
  accountUrl: string;
  attached: string[];
  linkedOnly: string[];
}): string {
  const esc = escapeHtml; // was a local `& < >`-only escaper (attribute-unsafe); now the shared full escaper
  const greeting = p.recipientName ? `Hi ${esc(p.recipientName.split(/\s+/)[0])},` : 'Hello,';
  const about = p.quoteNumber ? `quote ${p.quoteNumber}` : p.title;
  return `
    ${emailHero('file-text', p.accepted ? 'Your accepted quote' : 'Your quote is ready', p.title)}
    <p>${greeting}</p>
    ${p.message ? `<blockquote>${esc(p.message).replace(/\r?\n/g, '<br>')}</blockquote>` : ''}
    <p>${p.accepted ? 'Thank you for saying yes! Here is your quote again, to keep and look back at.' : 'Thank you for giving us the chance to work with you. We have put this quote together for you with care. Take your time, and ask us anything.'}</p>
    ${emailCards([
      { label: 'Quote', value: p.quoteNumber || p.title, lines: [p.expiresAt && !p.accepted ? `Valid until ${emailDate(p.expiresAt)}` : ''] },
      !!p.total && { label: 'Total', value: p.total },
    ])}
    ${emailButton('View Your Quote', p.viewUrl, true)}
    ${emailSteps(['Your Quote', 'Your Approval', 'We Get Started'], p.accepted ? 2 : 1)}
    ${p.itemsHtml}
    ${p.accepted ? '' : emailNext('What happens next', ['Open the quote and look through every detail.', 'Happy with it? Accept it online in a minute.', 'We confirm your order and get to work.'])}
    ${p.attached.length ? emailNote(`Attached: ${p.attached.map(esc).join(', ')}`) : ''}
    ${p.linkedOnly.length ? emailNote(`Available on the quote page: ${p.linkedOnly.map(esc).join(', ')}`) : ''}
    ${emailThanks(p.accepted ? 'Thank you for choosing us. We are looking forward to it.' : 'Thank you for considering us. We would love to make this happen with you.', p.sender)}
    ${customerQuickLinksHtml(p.accountUrl, about)}`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
