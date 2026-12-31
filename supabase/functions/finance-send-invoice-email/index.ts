// Email an invoice to its customer ("Send email"), or a payment reminder for it (mode 'reminder').
// The reminder lists every payment method the pay page offers. Auth: finance.
import { invoiceDisplayNumber } from '../_shared/finance/documentNumber.generated.ts';
import { createClient } from '@supabase/supabase-js';
import { jsonResponse as json } from '../_shared/http.ts';
import { formatMoney } from '../_shared/money.ts';
import { encodeBase64 } from 'https://deno.land/std@0.224.0/encoding/base64.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { escapeHtml } from '../_shared/html.ts';
import { emailButton, emailCards, emailFacts, emailHero, emailNext, emailNote, emailPanel, emailThanks } from '../_shared/email-parts.ts';
import { emailDate, emailLinesHtml, loadEmailLines } from '../_shared/document-email-lines.ts';
import { emailRefusal } from '../_shared/email-refusal.ts';
import { ensureInvoiceRf } from '../_shared/payments/invoice-rf.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { resolveDocumentEmailTemplate, withAllVars } from '../_shared/document-email-template.ts';
import { customerAccountUrl, customerAccountLinkHtml, customerQuickLinksHtml } from '../_shared/customer-account-link.ts';
import { bankTransferDetails, buyerPaymentProviders, invoicePaymentPolicy } from '../_shared/payments/buyer-options.ts';
import { bootstrapForFunction } from '../_shared/secrets-bootstrap.ts';
import { getStripe } from '../_shared/stripe-clients.ts';


const money = (v: number, c: string) => formatMoney(v, c);

Deno.serve(withApiLogging('finance-send-invoice-email', async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  // A TRUSTED INTERNAL CALLER IS ALLOWED, because the seeded "Invoice Issued" flow is one.
  const auth = await authenticate(req, { requireUser: false });
  if (!auth.success) return json({ error: auth.error ?? 'Unauthorized' }, 401);
  const internal = auth.level === 'secret';
  if (!internal && !auth.userId) return json({ error: 'Unauthorized' }, 401);

  const { invoice_id, to, mode } = await req.json().catch(() => ({}));
  if (!invoice_id) return json({ error: 'invoice_id is required' }, 400);
  const reminder = mode === 'reminder';
  if (reminder && internal) return json({ error: 'A reminder is sent by a person' }, 400);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  const { data: inv } = await supabase.from('invoices').select('*').eq('id', invoice_id).maybeSingle();
  if (!inv) return json({ error: 'invoice not found' }, 404);
  // Tenancy: bind to the caller's workspace so one tenant can't email another's invoice
  // (with full PII + myDATA MARK) to an arbitrary address by iterating invoice ids.
  if (!internal && !(await userHasWorkspaceCapability(supabase, auth.userId, inv.workspace_id, inv.pos_session_id ? ['finance.operate', 'invoice.issue'] : 'finance.operate'))) {
    return json({ error: 'Not authorized for this document' }, 403);
  }
  const outstanding = Number(inv.amount_due ?? 0);
  if (reminder && (!['issued', 'overdue', 'partially_paid'].includes(inv.status) || !(outstanding > 0.005))) {
    return json({ ok: false, error: 'Nothing is outstanding on this invoice, so there is nothing to remind about.' }, 422);
  }

  // Resolve the recipient.
  let email: string | null = to ?? null;
  let name = '';
  if (!email) {
    if (inv.customer_company_id) {
      const { data: c } = await supabase.from('crm_companies').select('name, email').eq('id', inv.customer_company_id).maybeSingle();
      email = c?.email ?? null; name = c?.name ?? '';
    } else if (inv.customer_contact_id) {
      const { data: c } = await supabase.from('crm_contacts').select('name, email').eq('id', inv.customer_contact_id).maybeSingle();
      email = c?.email ?? null; name = c?.name ?? '';
    }
  }
  if (!email) {
    // The seeded flow calls this for every issued invoice; a customer with no address is a skip, not a failed run.
    return internal
      ? json({ ok: true, skipped: 'no_recipient_email' })
      : json({ ok: false, error: 'No customer email on file. Add one in CRM or pass "to".' }, 422);
  }

  const { data: fs } = await supabase.from('finance_settings').select('business_name').eq('workspace_id', inv.workspace_id).maybeSingle();
  const sender = fs?.business_name || 'our company';
  const number = invoiceDisplayNumber(inv);
  const total = money(Number(inv.total ?? 0), inv.currency);
  // Escape any tenant/customer-supplied value interpolated into the email HTML.
  const esc = escapeHtml; // shared canonical escaper (was an identical local copy)
  const mark = inv.fiscal_mark ? emailNote(`myDATA MARK: <strong>${esc(inv.fiscal_mark)}</strong>`) : '';
  // The fiscal QR/URL proves the document to the tax authority — label it as such, not as a
  // generic "view the invoice" link (that's the pay link below).
  // AADE's own validation URL. This link said "Verify on myDATA (government)" and pointed at
  // `fiscal_qr_url` — the PROVIDER's rendering of the invoice. The label was false and the
  // customer was being sent to a copy of the document we never surface. No AADE URL, no link.
  const qr = inv.fiscal_aade_qr_url ? emailNote(`<a href="${esc(inv.fiscal_aade_qr_url)}">Verify on myDATA (government)</a>`) : '';

  // The online copy (#527): every invoice carries it, and it doubles as the pay page while money is owed.
  let payLinkHtml = '';
  // The bare URL as well as the rendered button: a workspace template composes its own call to
  // action, and it can only do that if it gets the address rather than our markup. (It could not
  // receive markup anyway — email-api escapes every variable it substitutes, which is what keeps
  // a tenant-authored template from being an HTML injection point.)
  let payUrl = '';
  try {
    const { data: token } = await supabase.rpc('mint_document_share_token', { p_kind: 'invoice', p_id: invoice_id });
    if (token) {
      const base = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '');
      payUrl = `${base}/pay/${token}`;
      const payable = Number(inv.amount_due ?? 0) > 0.005 && inv.status !== 'void' && inv.status !== 'credit_noted';
      payLinkHtml = emailButton(payable ? 'View and Pay Online' : 'View Online', payUrl, true);
    }
  } catch (e) {
    console.warn('pay link skipped', e);
  }

  // Best-effort. The service key, because the caller is already authorised and an automatic send has no user.
  let attachments: Array<{ filename: string; content: string }> | undefined;
  try {
    let pdfPath = inv.pdf_storage_path as string | null;
    const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/finance-invoice-pdf`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ invoice_id }),
    });
    const j = await r.json().catch(() => ({}));
    if (j?.pdf_storage_path) pdfPath = j.pdf_storage_path;
    if (pdfPath) {
      const { data: file } = await supabase.storage.from('pdf-documents').download(pdfPath);
      if (file) {
        const buf = new Uint8Array(await file.arrayBuffer());
        attachments = [{ filename: `invoice-${number}.pdf`, content: encodeBase64(buf) }];
      }
    }
  } catch (e) {
    console.warn('invoice PDF attach skipped', e);
  }

  // Viva RF bank-transfer code in the email body — so a customer who reads the email
  // (not just the attached PDF, and not the pay link) can still pay by bank transfer.
  // Same never-expiring code the PDF prints (ensureInvoiceRf is idempotent per amount).
  let rfHtml = '';
  let rfCode = '';
  try {
    if (Number(inv.amount_due ?? 0) > 0.005 && inv.status !== 'void' && inv.status !== 'credit_noted') {
      const rf = await ensureInvoiceRf(supabase, invoice_id);
      if (rf?.rfCode) {
        rfCode = rf.rfCode;
        // State the amount the CODE is for, not the invoice total. `ensureInvoiceRf` mints against
        // `amount_due`, so on a part-paid invoice this told the customer to transfer the full total
        // while the code expected the remainder — Viva matches by amount, so the payment would not
        // settle AND the customer would have overpaid by everything already paid.
        const rfAmount = money(Number(rf.amount ?? inv.amount_due ?? 0), inv.currency);
        rfHtml = emailPanel(emailNote('Pay by bank transfer, no IBAN needed')
          + `<p class="mk-code">${esc(rf.rfCode)}</p>`
          + emailNote(`Use this code as the payment reference in your banking app. Transfer exactly ${rfAmount}.`));
      }
    }
  } catch (e) {
    console.warn('invoice RF skipped', e);
  }

  const accountUrl = customerAccountUrl(email, inv.workspace_id);

  const dueLabel = inv.due_at
    ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${inv.due_at}T00:00:00Z`))
    : '';
  if (reminder) {
    await bootstrapForFunction();
    const policy = await invoicePaymentPolicy(supabase, invoice_id);
    const [providers, bank] = await Promise.all([
      buyerPaymentProviders(supabase, inv.workspace_id, !!(await getStripe()), policy),
      bankTransferDetails(supabase, inv.workspace_id, inv.currency || 'EUR', policy),
    ]);
    const amountDue = money(outstanding, inv.currency);
    const todayAthens = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date());
    const daysOverdue = inv.due_at ? Math.round((Date.parse(todayAthens) - Date.parse(inv.due_at)) / 86_400_000) : 0;
    const dueSentence = !inv.due_at ? `${amountDue} is still outstanding.`
      : daysOverdue > 0 ? `It was due on ${dueLabel} (${daysOverdue} day${daysOverdue === 1 ? '' : 's'} ago) and ${amountDue} is still outstanding.`
      : daysOverdue === 0 ? `It is due today, ${dueLabel}, and ${amountDue} is outstanding.`
      : `It is due on ${dueLabel}, and ${amountDue} is outstanding.`;

    const card = providers.some((p) => p.methods.includes('card'));
    const box = (title: string, body: string) =>
      emailPanel(`<p><strong>${title}</strong></p>${body}`);
    const options: string[] = [];
    if (payUrl) {
      options.push(box(card ? 'Pay by card online' : 'Pay online',
        emailButton(card ? `Pay ${amountDue} by Card` : 'View Invoice and Payment Options', payUrl)
        + (card ? '' : emailNote('You can also upload a proof of transfer there.'))));
    }
    if (rfCode) {
      options.push(box('Bank transfer with RF code (no IBAN needed)',
        `<p class="mk-code">${esc(rfCode)}</p>${emailNote(`Use this code as the payment reference in your banking app and transfer exactly ${esc(amountDue)}.`)}`));
    }
    if (bank && bank.accounts.length) {
      const rows = bank.accounts.map((a): [string, string] =>
        [a.bank_name ?? 'Bank', `${esc(a.iban)}${a.bic ? ` · BIC ${esc(a.bic)}` : ''}`]);
      options.push(box('Bank transfer',
        `${bank.beneficiary ? `<p>Beneficiary: <strong>${esc(bank.beneficiary)}</strong></p>` : ''}${emailFacts(rows)}${emailNote(`Please write <strong>${esc(number)}</strong> as the payment reference.`)}`));
    }
    if (bank?.revtag) {
      options.push(box('Revolut', `Send to <strong>@${esc(bank.revtag)}</strong> with reference <strong>${esc(number)}</strong>.`));
    }
    if (options.length === 0) {
      options.push('<p>Please contact us to arrange payment.</p>');
    }
    const bankText = (bank?.accounts ?? []).map((a) => `${a.bank_name ?? 'Bank'}: ${a.iban}${a.bic ? ` (BIC ${a.bic})` : ''}`).join('; ');

    const slug = (await resolveDocumentEmailTemplate(supabase, inv.workspace_id, 'invoice_reminder')) ?? 'finance.invoice_reminder';
    const variables = {
      ...withAllVars('invoice_reminder', {
        invoice_number: number,
        customer_name: name || 'customer',
        sender_name: sender,
        total,
        amount_due: amountDue,
        currency: inv.currency,
        due_date: dueLabel,
        due_sentence: dueSentence,
        days_overdue: String(Math.max(daysOverdue, 0)),
        pay_url: payUrl,
        rf_code: rfCode,
        bank_details: bankText,
        revtag: bank?.revtag ? `@${bank.revtag}` : '',
        account_url: accountUrl,
        fiscal_mark: inv.fiscal_mark,
      }),
      payment_options_html: options.join(''),
      account_link_html: customerAccountLinkHtml(accountUrl),
    };
    const { data: sent, error: sendErr } = await supabase.functions.invoke('email-api', {
      body: {
        action: 'send', to: email, subject: `Payment reminder: invoice ${number} from ${sender}`,
        templateSlug: slug, variables,
        emailType: 'transactional', tags: { feature: 'invoice_reminder', invoice_id },
        attachments, workspace_id: inv.workspace_id, requireWorkspaceSender: true,
      },
    });
    const refused = await emailRefusal(sent, sendErr);
    if (refused) return json({ ok: false, code: refused.code, error: refused.error }, refused.status);
    return json({ ok: true, sent_to: email });
  }

  const subject = `Invoice ${number} from ${sender}`;
  const closed = inv.status === 'void' || inv.status === 'credit_noted';
  const owed = !closed && outstanding > 0.005;
  const settled = inv.status === 'paid' && !owed;
  const [hero, thanks] = settled
    ? [emailHero('circle-check-big', 'All paid, thank you!', `Invoice ${number} is settled. Here is your copy to keep.`),
      'Thank you for your trust and for your payment. We hope to work with you again soon.']
    : closed
      ? [emailHero('receipt-text', `Invoice ${number}`, 'Here is a copy for your records.'), 'Thank you for working with us.']
      : [emailHero('receipt-text', 'Your invoice is ready', `Thank you for choosing ${sender}.`),
        'Thank you for your business. It means a lot to us, and we are here if you need anything at all.'];
  const intro = settled
    ? 'Your payment has reached us and there is nothing more to do. The full invoice is attached and stays available online.'
    : owed
      ? 'It was a pleasure working with you. Everything you need is below, and the full invoice is attached.'
      : 'The full invoice is attached and stays available online.';
  const lines = await loadEmailLines(supabase, 'invoice', invoice_id);
  const html = `
      ${hero}
      <p>Dear ${esc(name) || 'customer'},</p>
      <p>${intro}</p>
      ${emailCards([
        { label: 'Invoice', value: number, lines: [inv.issued_at ? `Issued ${emailDate(inv.issued_at)}` : ''] },
        owed
          ? { label: 'To Pay', value: money(outstanding, inv.currency), lines: [dueLabel ? `Due ${dueLabel}` : '', Math.abs(outstanding - Number(inv.total ?? 0)) > 0.005 ? `of ${total} in total` : ''] }
          : { label: 'Total', value: total, lines: [settled ? 'Paid in full' : ''] },
      ])}
      ${payLinkHtml}
      ${emailLinesHtml(lines, inv.currency ?? 'EUR', { net: inv.subtotal_net, vat: inv.vat_amount, otherTaxes: inv.tax_payable_delta, total: Number(inv.total ?? 0) })}
      ${rfHtml}
      ${owed && payUrl ? emailNext('What happens next', ['Open the invoice online and choose how you want to pay.', 'We confirm as soon as your payment arrives.']) : ''}
      ${emailThanks(thanks, sender)}
      ${customerQuickLinksHtml(accountUrl, `invoice ${number}`)}
      ${mark}
      ${qr}`;

  // A workspace can replace this body with one of its own templates (Email Marketing →
  // Templates → Use for → Invoice emails). Absent an assignment this is null and the built-in
  // `html`/`subject` above send exactly as before — the override is opt-in, per workspace.
  //
  // Both are passed: email-api uses the template's own subject when it has one and falls back to
  // ours, and the PDF attachment is independent of the body either way, so the invoice document
  // itself can never be lost by branding the email around it.
  const templateSlug = await resolveDocumentEmailTemplate(supabase, inv.workspace_id, 'invoice');
  const templateVars = templateSlug
    ? withAllVars('invoice', {
        invoice_number: number,
        customer_name: name,
        sender_name: sender,
        total,
        currency: inv.currency,
        due_date: dueLabel,
        pay_url: payUrl,
        rf_code: rfCode,
        fiscal_mark: inv.fiscal_mark,
        fiscal_qr_url: inv.fiscal_aade_qr_url,
        account_url: accountUrl,
      })
    : undefined;

  const { data: dispatch, error: dispatchErr } = await supabase.functions.invoke('email-api', {
    // Tenant business mail (invoice to the tenant's customer) → must send from the workspace's
    // own BYOK Resend, never the shared platform domain. requireWorkspaceSender makes email-api
    // 503 (code=workspace_sender_required) until BYOK is configured; the operator's root workspace is exempt.
    body: {
      action: 'send', to: email, subject, html,
      previewText: owed ? `${money(outstanding, inv.currency)}${dueLabel ? `, due ${dueLabel}` : ''}. Thank you for choosing ${sender}.` : `Thank you for choosing ${sender}.`,
      ...(templateSlug ? { templateSlug, variables: templateVars } : {}),
      emailType: 'transactional', tags: { feature: 'invoice_email', invoice_id },
      attachments, workspace_id: inv.workspace_id, requireWorkspaceSender: true,
    },
  });
  const refused = await emailRefusal(dispatch, dispatchErr);
  if (refused) return json({ ok: false, code: refused.code, error: refused.error }, refused.status);
  return json({ ok: true, sent_to: email });
}));
