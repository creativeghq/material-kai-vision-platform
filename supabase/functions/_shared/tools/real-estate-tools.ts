// Real Estate agent toolkit (`manage_real_estate`) for the `kai` agent. All-users; module +
// entitlement + realestate.* RBAC are enforced server-side in real-estate-api (this tool just calls
// it with the caller's JWT). Read-only actions today (0 credits) — AI listing copy (draft_description)
// lands with the P2 AI wave; syndicate lands with the P3 engine.
// `tool` is typed non-generically ON PURPOSE.
const { tool } = await import('npm:@langchain/core@1.2.9/tools') as {
  tool: <S extends { _output: unknown }>(
    fn: (input: S['_output']) => unknown,
    cfg: { name: string; description: string; schema: S; [k: string]: unknown },
  // Return stays `any`: consumers pass these to bindTools()/registerTools(), and narrowing it
  // to `unknown` would break them. The INPUT is what we want typed, and S gives us that.
  ) => any;
};
const { z } = await import('npm:zod@3.25.76');

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const MODULE_SLUG = 'real-estate';

import { callerDbClient } from '../caller-client.ts';
import { moduleGate } from './module-gate.ts';

async function callApi(jwt: string, workspaceId: string, action: string, extra: Record<string, unknown> = {}): Promise<any> {
  try {
    const resp = await fetch(`${SUPABASE_URL}/functions/v1/real-estate-api`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, workspace_id: workspaceId, ...extra }),
    });
    const text = await resp.text();
    let parsed: any = {};
    try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { error: text }; }
    if (!resp.ok) return { ok: false, status: resp.status, error: parsed?.error || `real-estate-api ${action} failed (${resp.status})` };
    return { ok: true, data: parsed };
  } catch (e) {
    return { ok: false, error: `real-estate-api ${action} call failed: ${(e as Error).message}` };
  }
}

async function listingTitle(jwt: string, userId: string, workspaceId: string, propertyId: string): Promise<string | null> {
  const { data } = await callerDbClient(jwt, userId, workspaceId)
    .from('properties').select('title').eq('id', propertyId).eq('workspace_id', workspaceId).maybeSingle();
  return data ? (data.title || 'Untitled listing') : null;
}

export const createManageRealEstateTool = (
  userId: string,
  workspaceId: string | undefined,
  jwt: string | undefined,
  onChunk?: (chunk: any) => void,
) => {
  return tool(
    async ({ action, status, property_type, transaction_type, title, price, town, scheduled_at, property_id, work_order_title, work_order_description, sale_price, commission_pct, deal_id, stage, deal_value, buyer_contact_id, area, crm_contact_id, scene_id, confirm }) => {
      if (!workspaceId) return JSON.stringify({ success: false, error: 'No active workspace.' });
      if (!jwt) return JSON.stringify({ success: false, error: 'Real Estate tools require an authenticated session.' });
      const denied = await moduleGate(workspaceId, MODULE_SLUG);
      if (denied) return denied;

      onChunk?.({ type: 'tool_progress', status: `real estate: ${action}...`, timestamp: Date.now() });

      switch (action) {
        case 'list_properties': {
          const res = await callApi(jwt, workspaceId, 'list-properties', { status, property_type });
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          const properties = res.data?.properties ?? [];
          onChunk?.({ type: 'real_estate_properties', properties, timestamp: Date.now() });
          return JSON.stringify({ success: true, count: properties.length, properties: properties.slice(0, 25) });
        }
        case 'get_property': {
          if (!property_id) return JSON.stringify({ success: false, error: 'property_id is required' });
          const res = await callApi(jwt, workspaceId, 'get-property', { property_id });
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          onChunk?.({ type: 'real_estate_property', property: res.data?.property, photos: res.data?.photos ?? [], timestamp: Date.now() });
          return JSON.stringify({ success: true, property: res.data?.property, photo_count: (res.data?.photos ?? []).length, inquiry_count: (res.data?.inquiries ?? []).length });
        }
        case 'find_leads': {
          const res = await callApi(jwt, workspaceId, 'list-inquiries', { status, property_id });
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          const inquiries = res.data?.inquiries ?? [];
          onChunk?.({ type: 'real_estate_leads', inquiries, timestamp: Date.now() });
          return JSON.stringify({ success: true, count: inquiries.length, inquiries: inquiries.slice(0, 25) });
        }
        case 'create_listing': {
          const fields: Record<string, unknown> = { title: title || 'Untitled listing', property_type: property_type || 'residential', transaction_type: transaction_type || 'sale' };
          if (price !== undefined) fields.price = price;
          if (town) fields.town = town;
          const res = await callApi(jwt, workspaceId, 'create-property', fields);
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          onChunk?.({ type: 'real_estate_listing_created', property: res.data?.property, timestamp: Date.now() });
          return JSON.stringify({ success: true, property: res.data?.property, note: 'Draft created. Add photos and details in the /properties workbench, then publish.' });
        }
        case 'publish_listing': {
          if (!property_id) return JSON.stringify({ success: false, error: 'property_id is required' });
          if (confirm !== true) {
            const label = await listingTitle(jwt, userId, workspaceId, property_id);
            if (!label) return JSON.stringify({ success: false, error: 'listing not found' });
            onChunk?.({
              type: 'action_confirmation',
              tool: 'manage_real_estate',
              input: { action, property_id },
              title: 'Publish this listing?',
              summary: `Take "${label}" live. It appears on the public listing page and in every portal feed it is enabled for, where anyone can see it and enquire.`,
              danger: true,
              toolkit_id: 'real-estate',
              timestamp: Date.now(),
            });
            return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval. Do not retry.' });
          }
          const res = await callApi(jwt, workspaceId, 'publish-property', { property_id });
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          // real-estate-api returns a 422 { code:'publish_blocked', errors } — surfaced via res.error above.
          onChunk?.({ type: 'real_estate_listing_published', property: res.data?.property, warnings: res.data?.warnings ?? [], timestamp: Date.now() });
          return JSON.stringify({ success: true, published: true, warnings: res.data?.warnings ?? [] });
        }
        case 'set_walkthrough': {
          if (!property_id) return JSON.stringify({ success: false, error: 'property_id is required' });
          const res = await callApi(jwt, workspaceId, 'update-property', { property_id, walkthrough_floor_plan_id: scene_id ?? null });
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          return JSON.stringify({ success: true, property_id, walkthrough: scene_id ?? null, note: scene_id ? 'The 3D walkthrough shows on the public listing page whenever the listing is live.' : 'The walkthrough is off this listing.' });
        }
        case 'schedule_viewing': {
          if (!property_id || !scheduled_at) return JSON.stringify({ success: false, error: 'property_id and scheduled_at (ISO datetime) are required' });
          const res = await callApi(jwt, workspaceId, 'create-viewing', { property_id, scheduled_at });
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          onChunk?.({ type: 'real_estate_viewing_scheduled', viewing: res.data?.viewing, timestamp: Date.now() });
          return JSON.stringify({ success: true, viewing: res.data?.viewing, note: 'Added to your calendar with a reminder.' });
        }
        case 'draft_description': {
          if (!property_id) return JSON.stringify({ success: false, error: 'property_id is required' });
          const res = await callApi(jwt, workspaceId, 'draft-description', { property_id });
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          onChunk?.({ type: 'real_estate_description_draft', draft: res.data, timestamp: Date.now() });
          return JSON.stringify({ success: true, title: res.data?.title, description_en: res.data?.description_en, credits: res.data?.credits, note: 'Draft copy — review and Save it on the listing.' });
        }
        case 'list_lettings': {
          const [tRes, mRes] = await Promise.all([
            callApi(jwt, workspaceId, 'list-tenancies', property_id ? { property_id } : {}),
            callApi(jwt, workspaceId, 'list-maintenance', { status: 'open' }),
          ]);
          if (!tRes.ok) return JSON.stringify({ success: false, error: tRes.error });
          const tenancies = tRes.data?.tenancies ?? [];
          const openWork = mRes.ok ? (mRes.data?.work_orders ?? []) : [];
          const lettingsPayload = {
            tenancy_count: tenancies.length,
            tenancies: tenancies.slice(0, 25).map((t: any) => ({ id: t.id, property: t.property?.title, tenant: t.tenant?.name, rent: t.rent_amount, currency: t.currency, frequency: t.rent_frequency, status: t.status })),
            open_work_orders: openWork.slice(0, 25).map((w: any) => ({ id: w.id, property: w.property?.title, title: w.title, priority: w.priority, status: w.status })),
          };
          onChunk?.({ type: 'real_estate_lettings', ...lettingsPayload, timestamp: Date.now() });
          return JSON.stringify({ success: true, ...lettingsPayload });
        }
        case 'log_maintenance': {
          if (!property_id || !work_order_title) return JSON.stringify({ success: false, error: 'property_id and work_order_title are required' });
          const res = await callApi(jwt, workspaceId, 'upsert-maintenance', { property_id, title: work_order_title, description: work_order_description });
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          onChunk?.({ type: 'real_estate_work_order', work_order: res.data?.work_order, timestamp: Date.now() });
          return JSON.stringify({ success: true, work_order: res.data?.work_order, note: 'Work order logged. Assign a contractor and track it in the listing Lettings tab.' });
        }
        case 'complete_sale': {
          if (!property_id || !sale_price) return JSON.stringify({ success: false, error: 'property_id and sale_price are required' });
          if (confirm !== true) {
            const label = await listingTitle(jwt, userId, workspaceId, property_id);
            if (!label) return JSON.stringify({ success: false, error: 'listing not found' });
            onChunk?.({
              type: 'action_confirmation',
              tool: 'manage_real_estate',
              input: { action, property_id, sale_price, ...(commission_pct !== undefined ? { commission_pct } : {}) },
              title: 'Mark this listing sold?',
              summary: `Mark "${label}" sold at ${sale_price} and calculate the commission`
                + (commission_pct !== undefined ? ` at ${commission_pct}%.` : ' at the listing\'s stored rate.')
                + ' The listing leaves the market.',
              danger: true,
              toolkit_id: 'real-estate',
              timestamp: Date.now(),
            });
            return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval. Do not retry.' });
          }
          const res = await callApi(jwt, workspaceId, 'complete-sale', { property_id, sale_price, ...(commission_pct !== undefined ? { commission_pct } : {}) });
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          const s = res.data?.sale;
          onChunk?.({ type: 'real_estate_sale', sale: s, commission_net: s?.commission_base, currency: s?.currency, timestamp: Date.now() });
          return JSON.stringify({ success: true, sale: s, commission_net: s?.commission_base, currency: s?.currency, note: 'Listing marked sold and commission calculated. Issue the commission invoice from the listing Offers tab in Finance when ready.' });
        }
        case 'list_deals': {
          // Real-estate deals are crm_deals of the real_estate type. Stage names come from the
          // rows, never a list in this file — each type owns its own stages.
          const sb = callerDbClient(jwt, userId, workspaceId);
          const { data: reType } = await sb.from('crm_deal_types').select('id').is('workspace_id', null).eq('key', 'real_estate').maybeSingle();
          if (!reType) return JSON.stringify({ success: false, error: 'the real_estate deal type is missing' });
          const { data, error } = await sb
            .from('crm_deals')
            .select('id, stage, status, value, title, property:properties ( title ), contact:crm_contacts!crm_deals_contact_id_fkey ( name )')
            .eq('workspace_id', workspaceId)
            .eq('deal_type_id', reType.id)
            .neq('status', 'lost');
          if (error) return JSON.stringify({ success: false, error: error.message });
          const deals = (data ?? []) as any[];
          const byStage: Record<string, any[]> = {};
          for (const d of deals) (byStage[d.stage] ??= []).push({ id: d.id, property: d.property?.title ?? d.title, buyer: d.contact?.name, value: d.value });
          onChunk?.({ type: 'real_estate_deals', open_count: deals.length, by_stage: byStage, timestamp: Date.now() });
          return JSON.stringify({ success: true, open_count: deals.length, by_stage: byStage });
        }
        case 'manage_deal': {
          if (!property_id && !deal_id) return JSON.stringify({ success: false, error: 'property_id (to create) or deal_id (to update) is required' });
          const sb = callerDbClient(jwt, userId, workspaceId);
          const { data: dealType } = await sb.from('crm_deal_types').select('id').is('workspace_id', null).eq('key', 'real_estate').maybeSingle();
          if (!dealType) return JSON.stringify({ success: false, error: 'the real_estate deal type is missing' });
          const { data: stageRows } = await sb.from('crm_deal_stages').select('key, sort').eq('deal_type_id', dealType.id).order('sort');
          const stages = (stageRows ?? []) as { key: string }[];
          // Validate against the TYPE's stages, not a hardcoded list. The composite FK would
          // reject a bad one anyway; a named error beats a constraint violation.
          if (stage && !stages.some((x) => x.key === stage)) {
            return JSON.stringify({ success: false, error: `unknown stage "${stage}" — this pipeline uses: ${stages.map((x) => x.key).join(', ')}` });
          }
          if (confirm !== true) {
            const sbr = callerDbClient(jwt, userId, workspaceId);
            let what = 'a new deal';
            if (deal_id) {
              const { data: d } = await sbr.from('crm_deals').select('title, stage, status, value')
                .eq('id', deal_id).eq('workspace_id', workspaceId).maybeSingle();
              if (!d) return JSON.stringify({ success: false, error: 'deal not found' });
              what = `"${d.title || 'this deal'}" (${d.stage}, ${d.status})`;
            } else {
              const label = await listingTitle(jwt, userId, workspaceId, property_id!);
              if (!label) return JSON.stringify({ success: false, error: 'listing not found' });
              what = `a new deal on "${label}"`;
            }
            const changes = [
              stage ? `stage → ${stage}` : '',
              status ? `status → ${status}` : '',
              deal_value !== undefined ? `value → ${deal_value}` : '',
              buyer_contact_id ? 'buyer set' : '',
            ].filter(Boolean).join(', ');
            onChunk?.({
              type: 'action_confirmation',
              tool: 'manage_real_estate',
              input: { action, property_id, deal_id, stage, status, deal_value, buyer_contact_id },
              title: deal_id ? 'Update this deal?' : 'Open a deal?',
              summary: `${deal_id ? 'Update' : 'Open'} ${what}${changes ? `: ${changes}` : ''}.`,
              danger: status === 'won' || status === 'lost',
              toolkit_id: 'real-estate',
              timestamp: Date.now(),
            });
            return JSON.stringify({ success: true, awaiting_confirmation: true, message: 'Awaiting the user\'s approval. Do not retry.' });
          }
          const fields: Record<string, unknown> = {};
          if (stage) fields.stage = stage;
          if (deal_value !== undefined) fields.value = deal_value;
          if (buyer_contact_id) fields.contact_id = buyer_contact_id;
          if (status === 'won' || status === 'lost' || status === 'open') fields.status = status;
          let deal: any = null;
          if (deal_id) {
            const { data, error } = await sb.from('crm_deals').update(fields).eq('id', deal_id).eq('workspace_id', workspaceId).select('*').maybeSingle();
            if (error) return JSON.stringify({ success: false, error: error.message });
            if (!data) return JSON.stringify({ success: false, error: 'deal not found' });
            deal = data;
          } else {
            if (!buyer_contact_id) return JSON.stringify({ success: false, error: 'a new deal needs buyer_contact_id — every deal is attached to a party' });
            const { data, error } = await sb.from('crm_deals').insert({
              workspace_id: workspaceId, deal_type_id: dealType.id, property_id,
              stage: (stage as string) || stages[0]?.key, status: 'open', ...fields,
            }).select('*').single();
            if (error) return JSON.stringify({ success: false, error: error.message });
            deal = data;
          }
          onChunk?.({ type: 'real_estate_deal', deal, timestamp: Date.now() });
          return JSON.stringify({ success: true, deal });
        }
        case 'cma_report': {
          if (!property_id && !property_type) return JSON.stringify({ success: false, error: 'property_id or property_type is required' });
          const res = await callApi(jwt, workspaceId, 'cma-report', { property_id, property_type, town, area });
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          const r = res.data;
          const cma = { suggested_price: r?.suggestion?.estimate ?? null, price_range: r?.suggestion ? [r.suggestion.low, r.suggestion.high] : null, median_per_sqm: r?.stats?.median_per_sqm, comparables: r?.stats?.count, avg_days_on_market: r?.stats?.avg_days_on_market, currency: r?.subject?.currency };
          onChunk?.({ type: 'real_estate_cma', ...cma, timestamp: Date.now() });
          return JSON.stringify({ success: true, ...cma, note: 'Comps-based CMA. Open the CMA button on the listing to save a client PDF.' });
        }
        case 'list_investments': {
          const res = await callApi(jwt, workspaceId, 'list-investments');
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          const r = res.data;
          const invPayload = { portfolios: r?.portfolios ?? [], investments: (r?.investments ?? []).slice(0, 25).map((iv: any) => ({ property_id: iv.property_id, property: iv.property?.title, net_yield_pct: iv.metrics?.net_yield_pct, cap_rate_pct: iv.metrics?.cap_rate_pct, monthly_cash_flow: iv.metrics?.monthly_cash_flow })) };
          onChunk?.({ type: 'real_estate_investments', ...invPayload, timestamp: Date.now() });
          return JSON.stringify({ success: true, ...invPayload });
        }
        case 'property_performance': {
          const sb = callerDbClient(jwt, userId, workspaceId);
          let pq = sb.from('properties').select('id, title').eq('workspace_id', workspaceId);
          if (property_id) pq = pq.eq('id', property_id);
          const { data: props, error: pErr } = await pq.order('created_at', { ascending: false }).limit(50);
          if (pErr) return JSON.stringify({ success: false, error: pErr.message });
          if (!props?.length) return JSON.stringify({ success: false, error: property_id ? 'listing not found' : 'No listings in this workspace yet.' });
          const { data, error } = await sb.rpc('get_property_performance', { p_property_ids: props.map((p: any) => p.id) });
          if (error) return JSON.stringify({ success: false, error: error.message });
          const titles = new Map(props.map((p: any) => [p.id, p.title]));
          const performance = ((data ?? []) as any[]).map((r) => ({ property: titles.get(r.property_id) ?? null, ...r }));
          onChunk?.({ type: 'real_estate_performance', performance, timestamp: Date.now() });
          return JSON.stringify({ success: true, count: performance.length, performance });
        }
        case 'property_links': {
          if (!property_id) return JSON.stringify({ success: false, error: 'property_id is required' });
          const sb = callerDbClient(jwt, userId, workspaceId);
          const { data: own } = await sb.from('properties').select('id, title').eq('id', property_id).eq('workspace_id', workspaceId).maybeSingle();
          if (!own) return JSON.stringify({ success: false, error: 'listing not found' });
          const [links, projects] = await Promise.all([
            sb.rpc('get_property_commercial_links', { p_property_id: property_id }),
            sb.rpc('get_property_projects', { p_property_id: property_id }),
          ]);
          if (links.error || projects.error) return JSON.stringify({ success: false, error: (links.error ?? projects.error)!.message });
          const linkPayload = { property: own.title, commercial: links.data, projects: projects.data ?? [] };
          onChunk?.({ type: 'real_estate_links', ...linkPayload, timestamp: Date.now() });
          return JSON.stringify({ success: true, ...linkPayload });
        }
        case 'rent_settlements': {
          const sb = callerDbClient(jwt, userId, workspaceId);
          let tq = sb.from('property_tenancies').select('id, property_id').eq('workspace_id', workspaceId);
          if (property_id) tq = tq.eq('property_id', property_id);
          const { data: tenancies, error: tErr } = await tq.limit(200);
          if (tErr) return JSON.stringify({ success: false, error: tErr.message });
          if (!tenancies?.length) return JSON.stringify({ success: true, count: 0, charges: [], note: 'No tenancies here, so no rent has been charged.' });
          const { data: charges, error: cErr } = await sb.from('property_rent_charges')
            .select('id, tenancy_id, due_date')
            .eq('workspace_id', workspaceId)
            .in('tenancy_id', tenancies.map((t: any) => t.id))
            .order('due_date', { ascending: false })
            .limit(50);
          if (cErr) return JSON.stringify({ success: false, error: cErr.message });
          if (!charges?.length) return JSON.stringify({ success: true, count: 0, charges: [], note: 'No rent charges have been raised yet.' });
          const { data, error } = await sb.rpc('get_rent_charge_settlements', { p_charge_ids: charges.map((c: any) => c.id) });
          if (error) return JSON.stringify({ success: false, error: error.message });
          const due = new Map(charges.map((c: any) => [c.id, c]));
          const settled = ((data ?? []) as any[]).map((r) => ({ due_date: due.get(r.charge_id)?.due_date ?? null, tenancy_id: due.get(r.charge_id)?.tenancy_id ?? null, ...r }));
          onChunk?.({ type: 'real_estate_rent_settlements', charges: settled, timestamp: Date.now() });
          return JSON.stringify({ success: true, count: settled.length, charges: settled });
        }
        case 'commission_splits': {
          const sb = callerDbClient(jwt, userId, workspaceId);
          let sq = sb.from('property_sales').select('id, property_id, completed_at').eq('workspace_id', workspaceId);
          if (property_id) sq = sq.eq('property_id', property_id);
          const { data: sales, error: sErr } = await sq.order('completed_at', { ascending: false, nullsFirst: false }).limit(25);
          if (sErr) return JSON.stringify({ success: false, error: sErr.message });
          if (!sales?.length) return JSON.stringify({ success: true, count: 0, splits: [], note: 'No completed sales yet.' });
          const { data, error } = await sb.rpc('get_sale_commission_splits', { p_sale_ids: sales.map((x: any) => x.id) });
          if (error) return JSON.stringify({ success: false, error: error.message });
          const splits = (data ?? []) as any[];
          onChunk?.({ type: 'real_estate_commission_splits', splits, timestamp: Date.now() });
          return JSON.stringify({ success: true, count: splits.length, splits });
        }
        case 'buyer_portal_link': {
          const res = await callApi(jwt, workspaceId, 'list-buyer-requirements', crm_contact_id ? { crm_contact_id } : {});
          if (!res.ok) return JSON.stringify({ success: false, error: res.error });
          const base = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '');
          const portals = (res.data?.requirements ?? []).filter((r: any) => r.portal_token).map((r: any) => ({ buyer: r.contact?.name, label: r.label, url: `${base}/buyer/${r.portal_token}` }));
          onChunk?.({ type: 'real_estate_portals', count: portals.length, portals, timestamp: Date.now() });
          return JSON.stringify({ success: true, count: portals.length, portals, note: 'Share a portal URL with the buyer — it shows their live matches and lets them favourite + request viewings.' });
        }
        default:
          return JSON.stringify({ success: false, error: `Unknown action: ${action}` });
      }
    },
    {
      name: 'manage_real_estate',
      description: [
        'Manage the workspace real-estate portfolio, leads, and viewings (Real Estate module).',
        'Reads (0 credits):',
        '  • list_properties — listings; optional status or property_type filter.',
        '  • get_property     — one listing with photo/inquiry counts (needs property_id).',
        '  • find_leads       — inquiries/leads; optional status/property_id. An invited agent sees only their own.',
        '  • list_lettings    — active tenancies + open maintenance work orders (optional property_id).',
        '  • list_deals       — the real-estate deal pipeline, grouped by stage (stages are configured per deal type).',
        '  • list_investments — investment portfolio roll-up + per-property yield/cash-flow (needs the Investments add-on).',
        '  • cma_report       — comparative market analysis: suggested price + comps stats (property_id, or property_type+town+area).',
        '  • buyer_portal_link— the shareable portal URL(s) for registered buyers (optional crm_contact_id).',
        '  • property_performance — days on market, views, inquiries, viewings, offers and price changes per listing (optional property_id; else the 50 newest).',
        '  • property_links   — what a listing is tied to commercially (orders, bills, what was sold, ordered and billed) and its projects (needs property_id).',
        '  • rent_settlements — each rent charge with what was received, what is outstanding and its payment status (optional property_id).',
        '  • commission_splits — how each sale\'s commission splits between agents and referrers, and what is paid (optional property_id).',
        'Writes:',
        '  • create_listing   — create a DRAFT listing (title + property_type + transaction_type; optional price, town). Returns the id to finish in the workbench.',
        '  • publish_listing  — take a listing live (needs property_id). ALWAYS asks the user to Approve/Decline first. Fails with the missing fields if compliance requirements aren’t met (GR: energy class + Electronic Building ID, short-let: ΑΜΑ).',
        '  • set_walkthrough  — show the scroll walkthrough of a 3D room on the listing (needs property_id + scene_id from manage_scenes list; omit scene_id to take it off).',
        '  • schedule_viewing — book a viewing (needs property_id + scheduled_at ISO datetime). Syncs to the calendar with a reminder.',
        '  • draft_description — AI-generate listing copy (needs property_id). CREDIT-METERED. Returns a draft to review, does not auto-save.',
        '  • log_maintenance  — raise a maintenance work order on a rental (needs property_id + work_order_title).',
        '  • complete_sale    — mark a listing sold + calculate commission (needs property_id + sale_price; optional commission_pct, else the listing’s stored rate). ALWAYS asks the user to Approve/Decline first. Does NOT issue the invoice — that’s a deliberate step in the workbench.',
        '  • manage_deal      — create a pipeline deal (property_id) or update one (deal_id): move stage, set deal_value/buyer_contact_id, or set status won/lost/open. ALWAYS asks the user to Approve/Decline first.',
      ].join('\n'),
      schema: z.object({
        action: z.enum(['list_properties', 'get_property', 'find_leads', 'list_lettings', 'list_deals', 'list_investments', 'cma_report', 'buyer_portal_link', 'property_performance', 'property_links', 'rent_settlements', 'commission_splits', 'create_listing', 'publish_listing', 'set_walkthrough', 'schedule_viewing', 'draft_description', 'log_maintenance', 'complete_sale', 'manage_deal']).describe('Which action to run.'),
        status: z.string().optional().describe('Filter by listing_status (properties) or inquiry status (leads).'),
        property_type: z.string().optional().describe('residential/commercial/land/other — filter, or category for create_listing.'),
        transaction_type: z.string().optional().describe('sale/rent/short_let/business_transfer — for create_listing.'),
        title: z.string().optional().describe('Listing title for create_listing.'),
        price: z.number().optional().describe('Asking price for create_listing.'),
        town: z.string().optional().describe('Town/area for create_listing.'),
        scheduled_at: z.string().optional().describe('ISO datetime for schedule_viewing.'),
        property_id: z.string().optional().describe('Target a specific listing (required for get_property/publish/schedule/draft/log_maintenance).'),
        scene_id: z.string().uuid().optional().describe('set_walkthrough: the 3D room, from manage_scenes list.'),
        work_order_title: z.string().optional().describe('Maintenance issue summary for log_maintenance.'),
        work_order_description: z.string().optional().describe('Optional detail for log_maintenance.'),
        sale_price: z.number().optional().describe('Agreed final sale price for complete_sale.'),
        commission_pct: z.number().optional().describe('Commission percent for complete_sale (defaults to the listing’s stored rate).'),
        deal_id: z.string().optional().describe('Target a pipeline deal for manage_deal (update/move/win/lose).'),
        stage: z.string().optional().describe('Pipeline stage key for manage_deal. Stages are configured per deal type — call list_deals first to see which are in use.'),
        deal_value: z.number().optional().describe('Deal value for manage_deal.'),
        buyer_contact_id: z.string().optional().describe('CRM contact id of the buyer for manage_deal.'),
        area: z.number().optional().describe('Floor area (m²) for an ad-hoc cma_report.'),
        crm_contact_id: z.string().optional().describe('Filter buyer_portal_link to one CRM contact.'),
        confirm: z.boolean().optional().describe('Do NOT set — the Approve/Decline card sets confirm:true on approval.'),
      }),
    },
  );
};
