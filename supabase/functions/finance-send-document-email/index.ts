// deno-lint-ignore-file no-explicit-any
// Email a credit note, delivery note or order to its party, with the online copy linked (#527).
// Called by a user (Email button) or by the seeded "… issued → Email" flows under the service role.
import { invoiceDisplayNumber } from '../_shared/finance/documentNumber.generated.ts';
import { createClient } from '@supabase/supabase-js';
import { encodeBase64 } from 'https://deno.land/std@0.224.0/encoding/base64.ts';
import { jsonResponse as json } from '../_shared/http.ts';
import { corsHeaders } from '../_shared/cors.ts';
import { escapeHtml as esc } from '../_shared/html.ts';
import { emailButton, emailCards, emailHero, emailNext, emailNote, emailSteps, emailThanks, replyLink } from '../_shared/email-parts.ts';
import { authenticate, userHasWorkspaceCapability } from '../_shared/auth.ts';
import { resolveDocumentEmailTemplate, withAllVars, type DocumentEmailKind } from '../_shared/document-email-template.ts';
import { emailDate, emailLinesHtml, loadEmailLines } from '../_shared/document-email-lines.ts';
import { emailRefusal } from '../_shared/email-refusal.ts';
import { withApiLogging } from '../_shared/api-logger.ts';
import { formatMoney } from '../_shared/money.ts';
import { customerAccountUrl, customerQuickLinksHtml } from '../_shared/customer-account-link.ts';

type Kind = 'credit_note' | 'delivery_note' | 'order';

async function partyEmail(db: any, companyId: string | null, contactId: string | null) {
  if (companyId) {
    const { data } = await db.from('crm_companies').select('name, email').eq('id', companyId).maybeSingle();
    return { email: data?.email ?? null, name: data?.name ?? '' };
  }
  if (contactId) {
    const { data } = await db.from('crm_contacts').select('name, email').eq('id', contactId).maybeSingle();
    return { email: data?.email ?? null, name: data?.name ?? '' };
  }
  return { email: null, name: '' };
}

/** A purchase order emailed by "Email supplier" is tagged `order_id` rather than linked as an entity. */
async function alreadyEmailed(db: any, kind: Kind, id: string): Promise<boolean> {
  const { data, error } = await db.from('email_logs').select('id')
    .or(kind === 'order' ? `entity_id.eq.${id},tags->>order_id.eq.${id}` : `entity_id.eq.${id}`)
    .not('status', 'in', '(failed,bounced)').limit(1);
  if (error) throw new Error(`could not read the email log: ${error.message}`);
  return (data ?? []).length > 0;
}

Deno.serve(withApiLogging('finance-send-document-email', async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const auth = await authenticate(req, { requireUser: false });
  if (!auth.success) return json({ error: auth.error ?? 'Unauthorized' }, 401);
  const internal = auth.level === 'secret';
  if (!internal && !auth.userId) return json({ error: 'Unauthorized' }, 401);

  const body = await req.json().catch(() => ({})) as { credit_note_id?: string; delivery_note_id?: string; order_id?: string; to?: string };
  const kind: Kind | null = body.credit_note_id ? 'credit_note' : body.delivery_note_id ? 'delivery_note' : body.order_id ? 'order' : null;
  const id = body.credit_note_id ?? body.delivery_note_id ?? body.order_id;
  if (!kind || !id) return json({ error: 'credit_note_id, delivery_note_id or order_id is required' }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const table = kind === 'credit_note' ? 'credit_notes' : kind === 'delivery_note' ? 'delivery_notes' : 'orders';
  const { data: doc } = await db.from(table).select('*').eq('id', id).maybeSingle();
  if (!doc) return json({ error: 'document not found' }, 404);
  const isPo = kind === 'order' && doc.order_type === 'purchase';
  const caps = kind === 'delivery_note' ? (['finance.operate', 'warehouse.manage'] as const)
    : kind === 'order' ? (['finance.operate', 'sales.portal'] as const) : ('finance.operate' as const);
  if (!internal && !(await userHasWorkspaceCapability(db, auth.userId, doc.workspace_id, caps))) {
    return json({ error: 'document not found' }, 404);
  }
  if (doc.status === 'draft') return json({ ok: false, error: 'Issue the document before emailing it.' }, 409);
  // An automatic send is once per document; a person pressing Email may always re-send.
  if (internal && await alreadyEmailed(db, kind, id)) return json({ ok: true, skipped: 'already_emailed' });

  let companyId: string | null = isPo ? doc.supplier_company_id : (doc.customer_company_id ?? null);
  let contactId: string | null = isPo ? doc.supplier_contact_id : (doc.customer_contact_id ?? null);
  let invoiceNumber: string | null = null;
  if (kind === 'credit_note' && doc.invoice_id) {
    const { data: src } = await db.from('invoices')
      .select('customer_company_id, customer_contact_id, display_number, internal_number').eq('id', doc.invoice_id).maybeSingle();
    companyId = src?.customer_company_id ?? null;
    contactId = src?.customer_contact_id ?? null;
    invoiceNumber = invoiceDisplayNumber(src) || null;
  }
  const party = await partyEmail(db, companyId, contactId);
  const email = body.to ?? party.email;
  if (!email) {
    return internal
      ? json({ ok: true, skipped: 'no_recipient_email' })
      : json({ ok: false, error: 'No email on file for this party. Add one in CRM or pass "to".' }, 422);
  }

  const { data: fs } = await db.from('finance_settings').select('business_name').eq('workspace_id', doc.workspace_id).maybeSingle();
  const sender = fs?.business_name || 'our company';
  const number = String((kind === 'credit_note' ? doc.credit_note_number : kind === 'delivery_note' ? doc.delivery_note_number : doc.order_number) ?? '');
  const label = kind === 'credit_note' ? 'Credit Note' : kind === 'delivery_note' ? 'Delivery Note' : isPo ? 'Purchase Order' : 'Order Confirmation';

  let viewUrl = '';
  const { data: token, error: tokenErr } = await db.rpc('mint_document_share_token', { p_kind: kind, p_id: id });
  if (tokenErr) console.warn('[finance-send-document-email] link skipped:', tokenErr.message);
  if (token) viewUrl = `${(Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '')}/d/${token}`;

  let attachments: Array<{ filename: string; content: string }> | undefined;
  if (kind !== 'order') {
    try {
      const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/finance-invoice-pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}` },
        body: JSON.stringify({ [`${kind}_id`]: id }),
      });
      const out = await r.json().catch(() => ({}));
      if (out?.pdf_storage_path) {
        const { data: file } = await db.storage.from('pdf-documents').download(out.pdf_storage_path);
        if (file) {
          attachments = [{
            filename: `${kind === 'credit_note' ? 'credit-note' : 'delivery-note'}-${number}.pdf`,
            content: encodeBase64(new Uint8Array(await file.arrayBuffer())),
          }];
        }
      }
    } catch (e) {
      console.warn('[finance-send-document-email] PDF attach skipped', e);
    }
  }

  const currency = doc.currency ?? 'EUR';
  const total = Number(doc.total ?? doc.amount ?? 0);
  const amount = formatMoney(total, currency);
  const lines = await loadEmailLines(db, kind, id);
  const list = kind === 'delivery_note' ? emailLinesHtml(lines, currency)
    : emailLinesHtml(lines, currency, { net: doc.subtotal_net, vat: doc.vat_amount, otherTaxes: doc.tax_payable_delta, total });
  const open = viewUrl ? emailButton(isPo ? 'View the Order' : 'View Online', viewUrl, true) : '';
  const cancelled = kind === 'order' && doc.status === 'cancelled';

  let main: string;
  let thanks = 'Thank you for choosing us. If anything is not as you expected, reply to this email and we will put it right.';
  if (isPo) {
    main = `${emailHero('clipboard-list', cancelled ? 'Order cancelled' : 'A new order for you', `Purchase order ${number} from ${sender}`)}
      <p>Dear ${esc(party.name) || 'supplier'},</p>
      <p>${cancelled ? 'This order has been cancelled. Here is a copy for your records.' : 'We would like to place the order below with you. Thank you for looking after it.'}</p>
      ${emailCards([{ label: 'Order', value: number, lines: [emailDate(doc.created_at)] }, { label: 'Total', value: amount }])}
      ${open}
      ${list}
      ${cancelled ? '' : emailNext('What we need from you', [
        `Confirm that you have received it: ${replyLink('Confirm by Email', `Order ${number} received`)}.`,
        'Tell us when the goods will be ready.',
        `Write ${esc(number)} on your delivery note and invoice.`,
      ])}`;
    thanks = 'Thank you for your cooperation. We value working with you.';
  } else if (kind === 'order') {
    const done = doc.status === 'fulfilled' ? 3 : 1;
    main = `${emailHero(cancelled ? 'shopping-bag' : 'party-popper', cancelled ? 'Your order was cancelled' : 'Thank you for your order!', cancelled ? `Order ${number}` : 'It is confirmed, and we are on it.')}
      <p>Dear ${esc(party.name) || 'customer'},</p>
      <p>${cancelled ? 'Here is a copy of the cancelled order for your records.' : `We are delighted that you chose <strong>${esc(sender)}</strong>. Here is what you ordered, so you can check that everything is right.`}</p>
      ${cancelled ? '' : emailSteps(['Confirmed', 'In Progress', 'Completed'], done)}
      ${emailCards([{ label: 'Order', value: number, lines: [emailDate(doc.created_at)] }, { label: 'Total', value: amount }])}
      ${open}
      ${list}
      ${cancelled || done === 3 ? '' : emailNext('What happens next', ['We get everything ready for you.', 'We keep you posted, so you always know where your order stands.'])}`;
  } else if (kind === 'credit_note') {
    main = `${emailHero('undo-2', 'We have credited you', `${amount} from ${sender}`)}
      <p>Dear ${esc(party.name) || 'customer'},</p>
      <p>Here is your credit note${invoiceNumber ? ` for invoice <strong>${esc(invoiceNumber)}</strong>` : ''}. The full document is attached for your records.</p>
      ${emailCards([{ label: 'Credit Note', value: number, lines: [invoiceNumber ? `For invoice ${invoiceNumber}` : ''] }, { label: 'Credited', value: amount }])}
      ${open}
      ${list}`;
    thanks = 'Thank you for your patience and for working with us.';
  } else {
    main = `${emailHero('truck', 'Your delivery note', `Here is what is in this delivery from ${sender}`)}
      <p>Dear ${esc(party.name) || 'customer'},</p>
      <p>Please check the goods against this list when they arrive. The full document is attached.</p>
      ${emailCards([{ label: 'Delivery Note', value: number }, !!doc.transport_date && { label: 'Transport Date', value: emailDate(String(doc.transport_date)) }])}
      ${open}
      ${list}
      ${emailNote(`Something missing or damaged? ${replyLink('Tell Us', `Delivery ${number}`)} and we will sort it out.`)}`;
  }
  const html = `
      ${main}
      ${emailThanks(thanks, sender)}
      ${isPo ? '' : customerQuickLinksHtml(customerAccountUrl(email, doc.workspace_id), `${label.toLowerCase()} ${number}`)}
      ${doc.fiscal_mark ? emailNote(`myDATA MARK: <strong>${esc(doc.fiscal_mark)}</strong>`) : ''}
      ${doc.fiscal_aade_qr_url ? emailNote(`<a href="${esc(doc.fiscal_aade_qr_url)}">Verify on myDATA (government)</a>`) : ''}`;

  const templateKind: DocumentEmailKind = isPo ? 'purchase_order' : kind;
  const templateSlug = await resolveDocumentEmailTemplate(db, doc.workspace_id, templateKind);
  const variables = withAllVars(templateKind, {
    document_number: number,
    invoice_number: invoiceNumber,
    [isPo ? 'supplier_name' : 'customer_name']: party.name,
    sender_name: sender,
    total: amount,
    currency,
    transport_date: doc.transport_date ? String(doc.transport_date).slice(0, 10) : '',
    view_url: viewUrl,
    fiscal_mark: doc.fiscal_mark,
    fiscal_qr_url: doc.fiscal_aade_qr_url,
    account_url: isPo ? '' : customerAccountUrl(email, doc.workspace_id),
  });

  const { data: dispatch, error: dispatchErr } = await db.functions.invoke('email-api', {
    body: {
      action: 'send', to: email, subject: `${label} ${number} from ${sender}`, html,
      ...(templateSlug ? { templateSlug, variables } : {}),
      emailType: 'transactional', tags: { feature: `${kind}_email`, document_id: id, ...(kind === 'order' ? { order_id: id } : {}) },
      attachments, workspace_id: doc.workspace_id, requireWorkspaceSender: true,
      entityType: kind, entityId: id,
    },
  });
  const refused = await emailRefusal(dispatch, dispatchErr);
  if (refused) return json({ ok: false, code: refused.code, error: refused.error }, refused.status);
  return json({ ok: true, sent_to: email });
}));
