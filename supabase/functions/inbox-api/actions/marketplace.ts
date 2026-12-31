import { jsonResponse as json } from '../../_shared/http.ts';
import { HttpError } from '../../_shared/api-logger.ts';
import { ACTIVE_MEMBER, BUSINESS_ROLES, callerRoleInWorkspace } from '../lib/access.ts';
import { insertMessageAndNotify } from '../lib/delivery.ts';
import type { InboxCall } from './call.ts';

export async function marketplaceActions({ db, userId, action, payload }: InboxCall): Promise<Response | null> {
  switch (action) {
    case 'create_marketplace_inquiry': {
      // Surplus Marketplace — a BUYER contacts a SELLER about an active listing. This
      // crosses the tenant wall (the buyer is not a member of the seller's workspace), so it can
      // only run here under the service role. The buyer joins as a `customer`-type participant on
      // a `customer` thread in the SELLER's workspace, so they are note-blind (resolveThreadAccess
      // gives isMember=false to non-member participants); the seller's owner/admins are added as
      // `member` participants so insertMessageAndNotify fires `inbox.message_received` to them.
      const listingId = String(payload.listing_id || '');
      const buyerWorkspaceId = String(payload.buyer_workspace_id || '');
      if (!listingId || !buyerWorkspaceId) throw new HttpError(400, 'listing_id and buyer_workspace_id are required');

      // Buyer must be an active business member of the workspace they inquire on behalf of.
      const buyerRole = await callerRoleInWorkspace(db, userId, buyerWorkspaceId);
      if (!buyerRole || !BUSINESS_ROLES.has(buyerRole)) {
        throw new HttpError(403, 'You are not a business member of that workspace');
      }

      const { data: listing } = await db
        .from('marketplace_listings')
        .select('id, workspace_id, title, status, qty_remaining, unit')
        .eq('id', listingId)
        .maybeSingle();
      const l = listing as { workspace_id?: string; title?: string; status?: string; unit?: string } | null;
      if (!l || l.status !== 'active') throw new HttpError(404, 'Listing not available');
      const sellerWorkspaceId = String(l.workspace_id);
      if (sellerWorkspaceId === buyerWorkspaceId) throw new HttpError(400, 'You cannot inquire on your own listing');

      const { data: buyerWs } = await db.from('workspaces').select('name').eq('id', buyerWorkspaceId).maybeSingle();
      const buyerName = (buyerWs as { name?: string } | null)?.name || 'A buyer';
      const qtyWanted = payload.qty_wanted != null ? Number(payload.qty_wanted) : null;
      const customMsg = payload.message != null ? String(payload.message).trim() : '';

      /** The sourcing demand must be the BUYER'S own line (#359 CM-9). */
      const demandType = (payload.demand_type === 'order_item' || payload.demand_type === 'quote_item')
        ? payload.demand_type
        : null;
      const demandId = demandType && payload.demand_id ? String(payload.demand_id) : null;
      if (demandType && demandId) {
        const { data: ownsDemand, error: demandErr } = await db.rpc('demand_line_belongs_to_workspace', {
          p_workspace_id: buyerWorkspaceId,
          p_demand_type: demandType,
          p_demand_id: demandId,
        });
        // 404 on both "no such line" and "not yours" — invariant 1, no id enumeration.
        if (demandErr || ownsDemand !== true) throw new HttpError(404, 'not found');
      }

      // Inquiry row (RLS would also allow the buyer to insert this directly; we do it here so the
      // whole bridge is one atomic, server-authored call).
      const { data: inq, error: inqErr } = await db.from('marketplace_inquiries').insert({
        listing_id: listingId,
        buyer_workspace_id: buyerWorkspaceId,
        buyer_user_id: userId,
        buyer_name: buyerName,
        qty_wanted: qtyWanted,
        message: customMsg || null,
        status: 'open',
        // Carry the sourcing demand so accept can materialize an allocation. Both verified above.
        demand_type: demandType,
        demand_id: demandId,
      }).select('id').single();
      if (inqErr) throw new HttpError(500, `Failed to create inquiry: ${inqErr.message}`);
      const inquiryId = (inq as { id: string }).id;

      // Thread in the seller's workspace.
      const { data: thread, error: thErr } = await db.from('inbox_threads').insert({
        workspace_id: sellerWorkspaceId,
        thread_type: 'customer',
        channel: 'internal',
        subject: `Surplus inquiry: ${l.title || 'listing'}`,
        created_by: userId,
        metadata: { marketplace_listing_id: listingId, marketplace_inquiry_id: inquiryId, buyer_workspace_id: buyerWorkspaceId },
      }).select('*').single();
      if (thErr) throw new HttpError(500, `Failed to open conversation: ${thErr.message}`);
      const threadRow = thread as Record<string, unknown>;
      const threadId = String(threadRow.id);

      // Buyer as note-blind customer participant (owner of the inquiry).
      const { data: buyerPart } = await db.from('inbox_participants').insert({
        thread_id: threadId, participant_type: 'customer', user_id: userId,
        workspace_id: null, thread_role: 'owner', added_by: userId,
      }).select('id').single();

      // Seller owner/admins as explicit member participants → shared inbox + notified.
      const { data: sellerMembers } = await db.from('workspace_members')
        .select('user_id, role, status').eq('workspace_id', sellerWorkspaceId).in('role', ['owner', 'admin']);
      for (const m of (sellerMembers || []) as Array<{ user_id: string; status?: string }>) {
        if (!ACTIVE_MEMBER(m.status)) continue;
        await db.from('inbox_participants').insert({
          thread_id: threadId, participant_type: 'member', user_id: m.user_id,
          workspace_id: sellerWorkspaceId, thread_role: 'participant', added_by: userId,
        });
      }

      // Initial message — notifies the seller participants (buyer is the sender, so skipped).
      const qtyLine = qtyWanted ? ` Quantity wanted: ${qtyWanted} ${l.unit || ''}.`.trimEnd() : '';
      const body = customMsg || `Hi, I'm interested in "${l.title || 'your listing'}".${qtyLine}`;
      await insertMessageAndNotify(db, {
        thread: threadRow,
        senderParticipantId: (buyerPart as { id?: string } | null)?.id ?? null,
        body,
        attachments: [],
        messageType: 'text',
        senderUserId: userId,
        senderLabel: `${buyerName} · marketplace`,
      });

      await db.from('marketplace_inquiries').update({ inbox_thread_id: threadId }).eq('id', inquiryId);
      return json({ inquiry_id: inquiryId, thread_id: threadId });
    }

    case 'accept_marketplace_inquiry': {
      // SELLER accepts a surplus inquiry → materialize a DRAFT purchase
      // order (+ an on_order allocation, if the inquiry carried a sourcing demand) in
      // the BUYER's workspace. Cross-tenant write under the service role; the caller
      // must be a business member of the SELLER's (listing's) workspace.
      const acceptInquiryId = String(payload.inquiry_id || '');
      if (!acceptInquiryId) throw new HttpError(400, 'inquiry_id is required');

      const { data: inqRow } = await db.from('marketplace_inquiries')
        .select('id, listing_id, buyer_workspace_id, qty_wanted, status, inbox_thread_id, demand_type, demand_id, accepted_order_id')
        .eq('id', acceptInquiryId).maybeSingle();
      const inq2 = inqRow as Record<string, any> | null;
      if (!inq2) throw new HttpError(404, 'Inquiry not found');
      if (inq2.status === 'accepted' && inq2.accepted_order_id) {
        return json({ inquiry_id: acceptInquiryId, order_id: inq2.accepted_order_id, already: true });
      }
      if (inq2.status !== 'open') throw new HttpError(409, `Inquiry is ${inq2.status}, not open`);

      const { data: listingRow } = await db.from('marketplace_listings')
        .select('id, workspace_id, seller_name, title, price, currency, unit, status, qty_remaining')
        .eq('id', inq2.listing_id).maybeSingle();
      const lst = listingRow as Record<string, any> | null;
      if (!lst) throw new HttpError(404, 'Listing not found');
      const sellerWs = String(lst.workspace_id);
      const buyerWs = String(inq2.buyer_workspace_id);

      const sellerRole = await callerRoleInWorkspace(db, userId, sellerWs);
      if (!sellerRole || !BUSINESS_ROLES.has(sellerRole)) {
        throw new HttpError(403, 'Only a member of the selling workspace can accept this inquiry');
      }

      const acceptQty = Number(payload.accepted_qty ?? inq2.qty_wanted ?? 1);
      const acceptPrice = Number(payload.unit_price ?? lst.price ?? 0);
      if (!Number.isFinite(acceptQty) || acceptQty <= 0) throw new HttpError(400, 'accepted_qty must be a positive number');
      if (inq2.qty_wanted != null && acceptQty > Number(inq2.qty_wanted)) {
        throw new HttpError(400, 'accepted_qty cannot exceed the quantity the buyer asked for');
      }
      if (lst.qty_remaining != null && acceptQty > Number(lst.qty_remaining)) {
        throw new HttpError(409, 'accepted_qty is more than the listing has left');
      }
      if (!Number.isFinite(acceptPrice) || acceptPrice < 0) throw new HttpError(400, 'unit_price must be zero or more');
      if (lst.price != null && acceptPrice > Number(lst.price)) {
        throw new HttpError(400, 'unit_price cannot be above the listed price');
      }
      const acceptCurrency = lst.currency || 'EUR';

      const { data: claimedInq, error: claimInqErr } = await db.from('marketplace_inquiries')
        .update({ status: 'accepted', accepted_at: new Date().toISOString() })
        .eq('id', acceptInquiryId).eq('status', 'open').select('id');
      if (claimInqErr) throw new HttpError(500, `Could not accept the inquiry: ${claimInqErr.message}`);
      if (!(claimedInq as unknown[] | null)?.length) throw new HttpError(409, 'This inquiry is already being accepted');
      const releaseInquiry = async () => {
        const { error } = await db.from('marketplace_inquiries')
          .update({ status: 'open', accepted_at: null })
          .eq('id', acceptInquiryId).eq('status', 'accepted').is('accepted_order_id', null);
        if (error) console.error('[inbox-api] could not reopen the inquiry after a failed accept', acceptInquiryId, error.message);
      };
      const sellerName = lst.seller_name || 'Marketplace seller';
      let acceptOrderId: string | null = null;
      let acceptOrderItemId: string | null = null;
      try {

        // Seller's legal-entity VAT (if their workspace links one) → carried onto the buyer-side
        // supplier row, where the _crm_link_platform_supplier trigger links the canonical identity.
        let sellerVat: string | null = null; let sellerCountry: string | null = null;
        const { data: sellerWsRow } = await db.from('workspaces').select('parent_crm_company_id').eq('id', sellerWs).maybeSingle();
        const parentCo = (sellerWsRow as Record<string, any> | null)?.parent_crm_company_id;
        if (parentCo) {
          const { data: co } = await db.from('crm_companies').select('vat_number, country_code').eq('id', parentCo).maybeSingle();
          sellerVat = (co as Record<string, any> | null)?.vat_number ?? null;
          sellerCountry = (co as Record<string, any> | null)?.country_code ?? null;
        }

        // Find-or-create a supplier in the BUYER's workspace representing the seller.
        let supplierCompanyId: string;
        const { data: existingSup, error: findErr } = await db.from('crm_companies')
          .select('id').eq('workspace_id', buyerWs).eq('is_supplier', true)
          .ilike('name', sellerName.replace(/[%_\\]/g, (c: string) => `\\${c}`)).order('created_at').limit(1).maybeSingle();
        if (findErr) throw new HttpError(500, `Failed to look up the supplier: ${findErr.message}`);
        if (existingSup) {
          supplierCompanyId = (existingSup as Record<string, any>).id;
        } else {
          const { data: newSup, error: supErr } = await db.from('crm_companies')
            // is_customer explicitly false — the column DEFAULTS TO TRUE, so the seller landed in
            // the buyer's customer lists as well as their supplier lists.
            .insert({ workspace_id: buyerWs, name: sellerName, is_supplier: true, is_customer: false, vat_number: sellerVat, country_code: sellerCountry })
            .select('id').single();
          if (supErr) throw new HttpError(500, `Failed to create supplier: ${supErr.message}`);
          supplierCompanyId = (newSup as Record<string, any>).id;
        }

        /** Re-checked at accept, not merely at create (#359 CM-9). */
        let productId: string | null = null;
        if (inq2.demand_type && inq2.demand_id) {
          const { data: stillOurs } = await db.rpc('demand_line_belongs_to_workspace', {
            p_workspace_id: buyerWs,
            p_demand_type: inq2.demand_type,
            p_demand_id: inq2.demand_id,
          });
          if (stillOurs !== true) throw new HttpError(404, 'not found');

          if (inq2.demand_type === 'order_item') {
            const { data: di } = await db.from('order_items').select('product_id').eq('id', inq2.demand_id).eq('workspace_id', buyerWs).maybeSingle();
            productId = (di as Record<string, any> | null)?.product_id ?? null;
          } else {
            const { data: di } = await db.from('quote_items')
              .select('product_id, quote:quotes!quote_id(workspace_id)')
              .eq('id', inq2.demand_id)
              .maybeSingle();
            const row = di as { product_id?: string; quote?: { workspace_id?: string } | Array<{ workspace_id?: string }> } | null;
            const q = Array.isArray(row?.quote) ? row?.quote[0] : row?.quote;
            productId = q?.workspace_id === buyerWs ? (row?.product_id ?? null) : null;
          }
        }

        const net = Math.round(acceptQty * acceptPrice * 100) / 100;

        const { data: ord, error: ordErr } = await db.from('orders').insert({
          workspace_id: buyerWs, order_type: 'purchase', status: 'draft',
          supplier_company_id: supplierCompanyId, currency: acceptCurrency,
          subtotal_net: net, vat_amount: 0, total: net,
          notes: `Sourced from marketplace listing "${lst.title || ''}" (${sellerName}).`,
        }).select('id').single();
        if (ordErr) throw new HttpError(500, `Failed to create purchase order: ${ordErr.message}`);
        acceptOrderId = (ord as Record<string, any>).id as string;

        const { data: oi, error: oiErr } = await db.from('order_items').insert({
          order_id: acceptOrderId, workspace_id: buyerWs, product_id: productId,
          description: lst.title || 'Marketplace item', quantity: acceptQty,
          unit_price: acceptPrice, unit_cost: acceptPrice, supplier_company_id: supplierCompanyId,
          net_value: net, vat_amount: 0, line_total: net, update_warehouse: true, sort_order: 0,
        }).select('id').single();
        if (oiErr) throw new HttpError(500, `Failed to create order line: ${oiErr.message}`);
        acceptOrderItemId = (oi as Record<string, any>).id as string;

        // on_order allocation against the sourcing demand (only when the inquiry carried one).
        if (inq2.demand_type && inq2.demand_id) {
          const { error: allocErr } = await db.from('stock_allocations').insert({
            workspace_id: buyerWs, demand_type: inq2.demand_type, demand_id: inq2.demand_id,
            product_id: productId, quantity: acceptQty, source_type: 'purchase_order',
            supply_order_item_id: acceptOrderItemId, status: 'on_order',
          });
          if (allocErr) throw new HttpError(500, `Failed to reserve against the demand: ${allocErr.message}`);
        }

        const { error: stampErr } = await db.from('marketplace_inquiries')
          .update({ accepted_order_id: acceptOrderId })
          .eq('id', acceptInquiryId);
        if (stampErr) throw new HttpError(500, `Purchase order created but the inquiry was not linked to it: ${stampErr.message}`);
      } catch (err) {
        if (acceptOrderId) {
          const { error: dropErr } = await db.from('orders').delete().eq('id', acceptOrderId).eq('status', 'draft');
          if (dropErr) console.error('[inbox-api] orphan draft PO left after a failed accept', acceptOrderId, dropErr.message);
        }
        await releaseInquiry();
        throw err;
      }
      const { error: soldErr } = await db.rpc('mark_listing_sold', { p_id: lst.id, p_qty: acceptQty });
      if (soldErr) console.error('[inbox-api] listing quantity not decremented', lst.id, soldErr.message);

      // Notify the buyer on the inquiry thread.
      if (inq2.inbox_thread_id) {
        const { data: thr } = await db.from('inbox_threads').select('*').eq('id', inq2.inbox_thread_id).maybeSingle();
        const { data: sellerPart } = await db.from('inbox_participants')
          .select('id').eq('thread_id', inq2.inbox_thread_id).eq('user_id', userId).maybeSingle();
        if (thr) {
          await insertMessageAndNotify(db, {
            thread: thr as Record<string, unknown>,
            senderParticipantId: (sellerPart as Record<string, any> | null)?.id ?? null,
            body: `Inquiry accepted — a draft purchase order for ${acceptQty} ${lst.unit || ''} at ${acceptPrice} ${acceptCurrency} was created in your workspace.`.replace(/\s+/g, ' ').trim(),
            attachments: [], messageType: 'text', senderUserId: userId, senderLabel: `${sellerName} · marketplace`,
          });
        }
      }

      return json({ inquiry_id: acceptInquiryId, order_id: acceptOrderId, order_item_id: acceptOrderItemId });
    }

    default:
      return null;
  }
}
