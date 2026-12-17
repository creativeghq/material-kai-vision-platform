// deno-lint-ignore-file no-explicit-any
/**
 * Tell the seeded flows a sales document was issued — ONE emitter. `finance-issue-invoice` is its
 * only caller, and calls it once the document is filed with AADE (or at issue where myDATA is off),
 * because the flow emails the customer the PDF. Receipt vs invoice follows the DOCUMENT TYPE.
 */
import { emitFlowEvent } from '../flow-events.ts';
import { invoiceDisplayNumber } from '../finance/documentNumber.generated.ts';

/** The member the operator-side bell goes to: who issued it, else who raised it, else the owner. */
async function notifyUserId(supabase: any, inv: any, actorUserId: string | null): Promise<string | null> {
  if (actorUserId) return actorUserId;
  if (inv.created_by) return inv.created_by;
  const { data } = await supabase.from('workspace_members').select('user_id')
    .eq('workspace_id', inv.workspace_id).eq('role', 'owner').eq('status', 'active')
    .order('created_at').limit(1).maybeSingle();
  return data?.user_id ?? null;
}

export async function emitDocumentIssued(supabase: any, invoiceId: string, actorUserId: string | null = null): Promise<void> {
  try {
    const { data: inv } = await supabase
      .from('invoices')
      .select('id, internal_number, display_number, document_type, total, currency, customer_company_id, customer_contact_id, workspace_id, created_by')
      .eq('id', invoiceId)
      .maybeSingle();
    if (!inv) return;
    const isReceipt = String(inv.document_type ?? '').startsWith('11');
    let name: string | null = null, email: string | null = null;
    if (inv.customer_company_id) {
      const { data: c } = await supabase.from('crm_companies').select('name, email').eq('id', inv.customer_company_id).maybeSingle();
      name = c?.name ?? null; email = c?.email ?? null;
    } else if (inv.customer_contact_id) {
      const { data: c } = await supabase.from('crm_contacts').select('name, first_name, last_name, email').eq('id', inv.customer_contact_id).maybeSingle();
      name = c?.name || [c?.first_name, c?.last_name].filter(Boolean).join(' ') || null; email = c?.email ?? null;
    }
    const userId = await notifyUserId(supabase, inv, actorUserId);
    const num = invoiceDisplayNumber(inv);
    const amount = `${Number(inv.total ?? 0).toFixed(2)} ${inv.currency ?? 'EUR'}`;
    const docWord = isReceipt ? 'Receipt' : 'Invoice';
    await emitFlowEvent(isReceipt ? 'receipt_issued' : 'invoice_issued', {
      type: isReceipt ? 'receipt_issued' : 'invoice_issued',
      user_id: userId ?? undefined,
      customer_email: email ?? undefined,
      customer_name: name ?? undefined,
      invoice_id: inv.id,
      document_number: num,
      document_type: inv.document_type ?? undefined,
      amount,
      currency: inv.currency ?? 'EUR',
      workspace_id: inv.workspace_id,
      title: `${docWord} ${num} issued`,
      body: `${docWord} ${num} for ${amount}${name ? ` to ${name}` : ''} has been issued.`,
      action_url: `/finance/invoices/${inv.id}`,
    }).catch(() => {});
  } catch { /* best-effort */ }
}
