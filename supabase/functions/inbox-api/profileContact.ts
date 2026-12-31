import type { DbClient } from '../_shared/supabase-client.ts';
import { jsonResponse as json } from '../_shared/http.ts';
import { getTrustedClientIp } from '../_shared/client-ip.ts';
import { HttpError } from '../_shared/api-logger.ts';
import { emitFlowEvent } from '../_shared/flow-events.ts';
import { allocateUserEmailAddress, resolveCustomer } from '../_shared/inbound-email.ts';
import { resolveSecret } from '../_shared/secrets.ts';
import { vatPctForCat } from '../_shared/vatVocabulary.generated.ts';
import { CRM_VAT_COLUMN, normalizeVat } from '../_shared/crm/vatNormalize.generated.ts';
import { DEFAULT_INBOUND_DOMAIN, PUBLIC_APP_URL, type Json } from './lib/config.ts';
import { ACTIVE_MEMBER } from './lib/access.ts';

// ── Public "Hire me" contact form (PublicProfilePage → HireMeModal) ───────────────────────────
// The modal is rendered on a PUBLIC profile page with no auth gate, but it wrote to
// profile_contact_requests straight from the browser and RLS only allows `authenticated` — so a
// logged-out visitor always got "Failed to send". The form was inert for exactly the audience it
// exists to serve. It posts here instead: Turnstile-gated, rate-limited, service-role insert.
const CONTACT_MAX_PER_RECIPIENT_HOUR = 20; // stops one profile being flooded
const CONTACT_MAX_PER_SENDER_WINDOW = 3;

const CONTACT_SENDER_WINDOW_MS = 10 * 60_000;

/** How far back a repeat enquiry is folded into the conversation it continues. */
const CONTACT_THREAD_REUSE_DAYS = 30;

/**
 * The trusted hop, for Turnstile's `remoteip`.
 *
 * This is not a quota key — the contact limits below are keyed on the recipient and the
 * sender's address — so the blast radius is smaller than the same shape elsewhere. But
 * `remoteip` is what Cloudflare scores the token against, and feeding it an address the
 * caller chose degrades exactly the risk signal the challenge exists to provide.
 */
function clientIp(req: Request): string {
  const ip = getTrustedClientIp(req);
  return ip === 'unknown' ? '0.0.0.0' : ip;
}

async function verifyTurnstile(db: DbClient, token: string, ip: string): Promise<boolean> {
  // Resolve through resolveSecret (env-first, then platform_secrets) — NOT Deno.env.get.
  // bootstrapForFunction() is supposed to copy platform_secrets into env, but it does that via
  // Deno.env.set, which this runtime denies (the bootstrap swallows the throw by design). Verified
  // live: with TURNSTILE_SECRET_KEY populated in platform_secrets and the function freshly
  // redeployed, Deno.env.get still returned undefined and this check silently failed OPEN.
  const secret = (await resolveSecret(db, 'TURNSTILE_SECRET_KEY').catch(() => ({ value: null })))?.value;
  if (!secret) return true; // genuinely not configured → fail-open, same contract as hr-careers
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret, response: token, remoteip: ip }),
  });
  return !!(await r.json().catch(() => ({ success: false }))).success;
}

/**
 * The workspace an enquiry for this person files into.
 *
 * Their inbound address already names one, and that is the answer whenever it exists — mail to
 * `you@mail.…` and a message through your profile are the same person being reached, so they must
 * not split across two workspaces. Otherwise: the workspace they OWN or administer, and only then
 * any active membership, so an enquiry for a professional never lands in someone else's team
 * inbox while their own sits empty.
 */
async function profileHostWorkspace(db: DbClient, userId: string): Promise<string | null> {
  const { data: addr } = await db
    .from('user_email_addresses').select('workspace_id').eq('user_id', userId).maybeSingle();
  const fromAddress = (addr as { workspace_id?: string } | null)?.workspace_id;
  if (fromAddress) return fromAddress;

  const { data: mems } = await db
    .from('workspace_members').select('workspace_id, role, status').eq('user_id', userId);
  const active = ((mems || []) as Array<{ workspace_id: string; role: string; status: string }>)
    .filter((m) => ACTIVE_MEMBER(m.status));
  const owned = active.find((m) => m.role === 'owner' || m.role === 'admin');
  return (owned ?? active[0])?.workspace_id ?? null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface HireService {
  id: string;
  name: string;
  workspace_id: string;
  list_price: number | null;
  currency: string;
  vat_category: number | null;
  unit: string | null;
}

interface HireOrderRecord {
  order_id: string;
  invoice_id: string;
  internal_number: string;
  total: number;
  currency: string;
  document_type: string | null;
  pay_token: string;
  pay_url: string;
  created_at: string;
}

/**
 * The services a visitor ticked, resolved against what the PROFILE OWNER lists — the same rows
 * `get_public_profile_services` shows them. An id the owner does not list is dropped: it is a
 * mistake or somebody else's product, and neither belongs on this order. A member's listed
 * services all live in one workspace by construction (a listing is per product, a product per
 * workspace), so the first one names the workspace the order files into.
 */
async function resolveProfileHire(
  db: DbClient,
  profileUserId: string,
  ids: string[],
): Promise<{ workspaceId: string | null; services: HireService[]; unpriced: string[] }> {
  if (ids.length === 0) return { workspaceId: null, services: [], unpriced: [] };
  const { data: rows, error } = await db
    .from('products')
    .select('id, name, workspace_id, mydata_vat_category, metadata')
    .in('id', ids)
    .eq('item_type', 'service')
    .eq('profile_user_id', profileUserId);
  if (error) throw new HttpError(500, 'Could not read the services.');
  const products = (rows ?? []) as Array<{
    id: string; name: string; workspace_id: string; mydata_vat_category: number | null; metadata: Record<string, unknown> | null;
  }>;
  if (products.length === 0) return { workspaceId: null, services: [], unpriced: [] };
  const workspaceId = products[0].workspace_id;
  const inWorkspace = products.filter((p) => p.workspace_id === workspaceId);
  const { data: prices } = await db
    .from('product_prices')
    .select('product_id, list_price, currency, unit')
    .eq('workspace_id', workspaceId)
    .in('product_id', inWorkspace.map((p) => p.id))
    .is('variant_key', null);
  const priceBy = new Map<string, { list_price: number | null; currency: string | null; unit: string | null }>();
  for (const p of (prices ?? []) as Array<{ product_id: string; list_price: number | null; currency: string | null; unit: string | null }>) {
    priceBy.set(p.product_id, p);
  }
  const services: HireService[] = inWorkspace.map((p) => {
    const pr = priceBy.get(p.id);
    const metaUnit = p.metadata && typeof p.metadata.unit === 'string' ? (p.metadata.unit as string) : null;
    return {
      id: p.id,
      name: p.name,
      workspace_id: p.workspace_id,
      list_price: pr?.list_price != null ? Number(pr.list_price) : null,
      currency: pr?.currency ?? 'EUR',
      vat_category: p.mydata_vat_category ?? null,
      unit: pr?.unit ?? metaUnit,
    };
  });
  return { workspaceId, services, unpriced: services.filter((s) => s.list_price == null).map((s) => s.name) };
}

/**
 * Who the ORDER is for.
 *
 * Retail = the CRM contact the enquiry already created. A visitor who gave a VAT number is buying
 * as a business: find that company in the workspace by its NORMALISED VAT (`vat_norm`, a generated
 * column — the same matcher the CRM uses), else create it from an allowlisted set of fields, and
 * link the contact to it. Both ids travel: the invoice takes at least one, and the document-type
 * derivation reads the company first, which is what makes the pre-invoice a τιμολόγιο.
 */
async function resolveHireParty(
  db: DbClient,
  workspaceId: string,
  customer: { contactId: string | null; companyId: string | null },
  biz: { companyName: string; vatNumber: string; email: string },
): Promise<{ contactId: string | null; companyId: string | null }> {
  const vat = normalizeVat(biz.vatNumber);
  if (!vat) return { contactId: customer.contactId, companyId: customer.companyId };

  const { data: existing } = await db
    .from('crm_companies').select('id').eq('workspace_id', workspaceId).eq(CRM_VAT_COLUMN, vat).limit(1).maybeSingle();
  let companyId = (existing as { id?: string } | null)?.id ?? null;
  if (!companyId) {
    const { data: created, error } = await db
      .from('crm_companies')
      .insert({
        workspace_id: workspaceId,
        name: biz.companyName || `Company ${biz.vatNumber}`,
        vat_number: biz.vatNumber,
        email: biz.email,
      })
      .select('id')
      .single();
    if (error || !created) {
      console.error('[inbox-api] profile_contact: could not create the buyer company — ordering to the contact instead:', error?.message);
      return { contactId: customer.contactId, companyId: customer.companyId };
    }
    companyId = (created as { id: string }).id;
  }
  if (customer.contactId) {
    const { error: linkErr } = await db
      .from('crm_company_contacts')
      .insert({ company_id: companyId, contact_id: customer.contactId });
    // Already linked is fine; anything else is worth a line but must not lose the order.
    if (linkErr && linkErr.code !== '23505') console.warn('[inbox-api] profile_contact: contact→company link failed:', linkErr.message);
  }
  return { contactId: customer.contactId, companyId };
}

/**
 * Open the sales order + draft pre-invoice for a hire. The VAT rate per line comes from the
 * mirrored vocabulary (`vatPctForCat`): the service's own category when it has one, else the
 * workspace default — the SQL side owns no copy of that table and takes the rate as an argument.
 */
async function createHireOrder(
  db: DbClient,
  args: {
    workspaceId: string;
    profileUserId: string;
    party: { contactId: string | null; companyId: string | null };
    services: HireService[];
    threadId: string;
    notes: string;
  },
): Promise<HireOrderRecord> {
  const { data: fs } = await db
    .from('finance_settings').select('default_vat_rate').eq('workspace_id', args.workspaceId).maybeSingle();
  const defaultRate = Number((fs as { default_vat_rate?: number | null } | null)?.default_vat_rate ?? 24);
  const lines = args.services.map((s) => ({
    product_id: s.id,
    quantity: 1,
    vat_percent: vatPctForCat(s.vat_category, defaultRate),
  }));
  const { data, error } = await db.rpc('create_service_order_from_profile', {
    p_workspace_id: args.workspaceId,
    p_profile_user_id: args.profileUserId,
    p_customer_contact_id: args.party.contactId,
    p_customer_company_id: args.party.companyId,
    p_lines: lines,
    p_thread_id: args.threadId,
    p_notes: args.notes,
  });
  if (error) throw new Error(error.message);
  const out = (data ?? {}) as {
    order_id?: string; invoice_id?: string; internal_number?: string; document_type?: string | null;
    pay_token?: string; total?: number | string; currency?: string;
  };
  if (!out.order_id || !out.invoice_id || !out.pay_token) throw new Error('order RPC returned no document');
  return {
    order_id: out.order_id,
    invoice_id: out.invoice_id,
    internal_number: out.internal_number ?? '',
    total: Number(out.total ?? 0),
    currency: out.currency ?? 'EUR',
    document_type: out.document_type ?? null,
    pay_token: out.pay_token,
    pay_url: `${PUBLIC_APP_URL}/pay/${out.pay_token}`,
    created_at: new Date().toISOString(),
  };
}

export async function handleProfileContact(db: DbClient, req: Request, payload: Json): Promise<Response> {
  const toUserId = String((payload as Record<string, unknown>).to_user_id ?? '').trim();
  const name = String((payload as Record<string, unknown>).from_name ?? '').trim().slice(0, 200);
  const email = String((payload as Record<string, unknown>).from_email ?? '').trim().slice(0, 200).toLowerCase();
  const message = String((payload as Record<string, unknown>).message ?? '').trim().slice(0, 5000);
  const servicesRaw = (payload as Record<string, unknown>).services_requested;
  const requestedNames = Array.isArray(servicesRaw)
    ? servicesRaw.map((s) => String(s).slice(0, 120)).slice(0, 20)
    : [];
  // Service IDS, not just names: a name is an enquiry; the id of a PRICED listed service is an
  // order. A business buyer states the company + VAT so the pre-invoice is born a τιμολόγιο.
  const serviceIdsRaw = (payload as Record<string, unknown>).service_ids;
  const serviceIds = Array.isArray(serviceIdsRaw)
    ? [...new Set(serviceIdsRaw.map((s) => String(s)).filter((s) => UUID_RE.test(s)))].slice(0, 20)
    : [];
  const companyName = String((payload as Record<string, unknown>).company_name ?? '').trim().slice(0, 200);
  const vatNumber = String((payload as Record<string, unknown>).vat_number ?? '').trim().slice(0, 32);

  if (!toUserId || !name || !email || !message) throw new HttpError(400, 'name, email and message are required');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Please enter a valid email address.');

  // The recipient must be a real profile; never let a caller aim a request at an arbitrary uuid.
  const { data: recipient } = await db.from('user_profiles').select('user_id').eq('user_id', toUserId).maybeSingle();
  if (!recipient) throw new HttpError(404, 'Profile not found');

  // Rate limits count the MESSAGES this path has written, which is why each one carries
  // `source`, `email_from` and `profile_user_id` in its own metadata — a thread is reused by a
  // repeat sender, so counting threads would let the second enquiry onward through free.
  const since = new Date(Date.now() - CONTACT_SENDER_WINDOW_MS).toISOString();
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const contactMessages = () => db.from('inbox_messages')
    .select('*', { count: 'exact', head: true })
    .eq('metadata->>source', 'public_profile');
  const [
    { count: bySender, error: senderErr },
    { count: byRecipient, error: recipientErr },
  ] = await Promise.all([
    contactMessages().eq('metadata->>email_from', email).gte('created_at', since),
    contactMessages().eq('metadata->>profile_user_id', toUserId).gte('created_at', hourAgo),
  ]);
  // Both counts ARE the enforcement decision, so neither may be read as zero when it could not be
  // answered. `count ?? 0` on a failed query opened this public form to unlimited messages at a
  // stranger's inbox, and reported nothing while doing it.
  if (senderErr || recipientErr) {
    console.error('[inbox-api] contact rate-limit count failed — refusing (fail closed):', (senderErr ?? recipientErr)?.message);
    throw new HttpError(429, 'Too many messages right now — please try again later.');
  }
  if ((bySender ?? 0) >= CONTACT_MAX_PER_SENDER_WINDOW || (byRecipient ?? 0) >= CONTACT_MAX_PER_RECIPIENT_HOUR) {
    throw new HttpError(429, 'Too many messages right now — please try again later.');
  }

  // Bot check LAST, immediately before the write. Everything above is a cheap local guard
  // (shape, recipient exists, rate limit) with no side effects, so running them first means a
  // malformed or flooding request never burns a Turnstile verification — and it keeps those
  // guards observable to an automated caller that cannot mint a challenge token.
  if (!(await verifyTurnstile(db, String((payload as Record<string, unknown>).turnstile_token ?? ''), clientIp(req)))) {
    throw new HttpError(400, 'Bot check failed — please retry.');
  }

  // The services the visitor picked, resolved against the PROFILE OWNER's own listing. An id that
  // is not one of theirs is dropped here: a visitor names ids, and the order below must only ever
  // hold what this profile actually offers.
  const hire = await resolveProfileHire(db, toUserId, serviceIds);
  const serviceNames = [...new Set([...requestedNames, ...hire.services.map((s) => s.name)])].slice(0, 20);

  // The order lives where the services live, and the conversation with the order — so a hire of
  // listed services files into the services' workspace. A plain enquiry keeps the inbound-address
  // / membership derivation.
  const workspaceId = hire.workspaceId ?? await profileHostWorkspace(db, toUserId);
  // 5xx on purpose: a professional publishing a profile with nowhere to receive is a platform
  // fault, and the api-logger reports 5xx to Sentry while it deliberately never reports a 4xx.
  // Telling the visitor to try another way beats accepting a message into a hole.
  if (!workspaceId) throw new HttpError(503, 'This profile cannot receive messages right now.');

  // The mailbox the reply will go OUT from, allocated on first need exactly as opening the Inbox
  // allocates it. Without a real address on both ends the email relay in insertMessageAndNotify
  // silently skips — the member would see their own reply and the sender would receive nothing.
  const domain = (await resolveSecret(db, 'INBOUND_EMAIL_DOMAIN')).value || DEFAULT_INBOUND_DOMAIN;
  const allocation = await allocateUserEmailAddress(db, { userId: toUserId, workspaceId, domain });
  const { data: addrRow } = await db
    .from('user_email_addresses').select('id, full_address').eq('user_id', toUserId).maybeSingle();
  const mailbox = (addrRow as { full_address?: string } | null)?.full_address ?? null;
  const addressId = (addrRow as { id?: string } | null)?.id ?? null;
  // `taken`/`invalid` mean the handle needs a human choice; the enquiry still has to land, so it
  // files without a reply-from address and the member answers from the composer once they pick one.
  if (!allocation.ok && !mailbox) {
    console.warn('[inbox-api] profile_contact: no inbound address for', toUserId, allocation.reason);
  }

  // The sender becomes a CRM contact the same way an inbound email sender does — same matcher,
  // same `crm_contact_created` flow. An enquiry off a public profile IS a lead.
  const customer = await resolveCustomer(db, workspaceId, email, name, toUserId);

  const meta: Record<string, unknown> = {
    // The one field the transport cannot tell you: `channel` says this replies by email, and
    // says nothing about a stranger having found a public profile page. See inboxSource.ts.
    source: 'public_profile',
    profile_user_id: toUserId,
    email_from: email,
    ...(mailbox ? { email_to: mailbox } : {}),
    ...(addressId ? { email_address_id: addressId } : {}),
    from_name: name,
    // The only thing this form carries that no channel does — rendered in the thread details.
    ...(serviceNames.length ? { services_requested: serviceNames } : {}),
  };

  // Fold a repeat enquiry from the same person into the conversation it continues, rather than
  // stacking three near-identical threads on a member who has answered none of them yet.
  const reuseSince = new Date(Date.now() - CONTACT_THREAD_REUSE_DAYS * 86_400_000).toISOString();
  const { data: existingThread } = await db.from('inbox_threads')
    .select('id, metadata')
    .eq('workspace_id', workspaceId)
    .eq('metadata->>source', 'public_profile')
    .eq('metadata->>profile_user_id', toUserId)
    .eq('metadata->>email_from', email)
    .is('archived_at', null)
    .eq('status', 'open')
    .gte('last_message_at', reuseSince)
    .order('last_message_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  let threadId = (existingThread as { id?: string } | null)?.id ?? null;
  let customerParticipantId: string | null = null;

  if (threadId) {
    // Merge rather than replace: an earlier enquiry's services must survive a later message
    // that ticked none.
    const prior = ((existingThread as { metadata?: Record<string, unknown> } | null)?.metadata ?? {});
    const priorServices = Array.isArray(prior.services_requested) ? prior.services_requested as string[] : [];
    const merged = [...new Set([...priorServices, ...serviceNames])];
    await db.from('inbox_threads')
      .update({
        metadata: { ...prior, ...meta, ...(merged.length ? { services_requested: merged } : {}) },
        last_message_at: new Date().toISOString(),
      })
      .eq('id', threadId);
    if (customer.contactId) {
      const { data: cp } = await db.from('inbox_participants').select('id')
        .eq('thread_id', threadId).eq('contact_id', customer.contactId).limit(1).maybeSingle();
      customerParticipantId = (cp as { id?: string } | null)?.id ?? null;
    }
  } else {
    // agent_state stays 'off'. Every other inbound channel auto-engages the assistant on the
    // workspace setting, and this is the one place that would be wrong: "hire me" is addressed
    // to a PERSON by someone who chose them off their profile, and an instant AI answer is the
    // one reply that loses the job. The Bot toggle hands it over when the member wants that.
    const { data: created, error: threadErr } = await db.from('inbox_threads')
      .insert({
        workspace_id: workspaceId,
        thread_type: 'customer',
        channel: 'email',
        subject: `Enquiry from ${name}`,
        status: 'open',
        metadata: meta,
        agent_state: 'off',
        last_message_at: new Date().toISOString(),
      })
      .select('id')
      .single();
    if (threadErr) throw new HttpError(500, 'Could not deliver your message.');
    threadId = (created as { id: string }).id;

    if (customer.contactId) {
      const { data: cust } = await db.from('inbox_participants')
        .insert({
          thread_id: threadId, participant_type: 'customer',
          contact_id: customer.contactId, thread_role: 'participant',
        })
        .select('id')
        .single();
      customerParticipantId = (cust as { id?: string } | null)?.id ?? null;
    }

    // The profile owner owns the thread — a message aimed at a person lands on that person,
    // and the owner participant is also what makes it visible to them regardless of role.
    const { error: ownerErr } = await db.from('inbox_participants').insert({
      thread_id: threadId, participant_type: 'member', user_id: toUserId,
      workspace_id: workspaceId, thread_role: 'owner', added_by: toUserId,
    });
    if (ownerErr) throw new HttpError(500, 'Could not deliver your message.');
  }

  // A hire of PRICED services is a sales ORDER with a draft pre-invoice, born payable — one SQL
  // transaction (`create_service_order_from_profile`) through the same order→invoice writer the
  // quote path uses, filed against this conversation. Anything else stays an enquiry: a service
  // priced "on request", no CRM contact (a colleague writing in), or the writer refusing (an
  // unjustified 0% line). A refusal is logged and NOT shown — the message still lands and the
  // professional quotes by hand, which is exactly what the enquiry path exists for.
  let hireOrder: HireOrderRecord | null = null;
  let hireSuffix = '';
  if (hire.services.length > 0 && hire.unpriced.length === 0 && customer.contactId) {
    try {
      const party = await resolveHireParty(db, workspaceId, customer, { companyName, vatNumber, email });
      hireOrder = await createHireOrder(db, {
        workspaceId, profileUserId: toUserId, party, services: hire.services, threadId,
        notes: `Hired from public profile by ${name} <${email}>`,
      });
      hireSuffix = `\n\n— Order ${hireOrder.internal_number}: ${hireOrder.total.toFixed(2)} ${hireOrder.currency} incl. VAT`
        + ` (${hire.services.map((s) => s.name).join(', ')}). Pay online: ${hireOrder.pay_url}`;
      // On the thread, so the rail can show the amount and re-send the pay link.
      const { data: cur, error: curErr } = await db.from('inbox_threads').select('metadata').eq('id', threadId).maybeSingle();
      if (curErr) throw curErr;
      const { error: hoErr } = await db.from('inbox_threads')
        .update({ metadata: { ...(((cur as { metadata?: Record<string, unknown> } | null)?.metadata) ?? {}), hire_order: hireOrder } })
        .eq('id', threadId);
      if (hoErr) console.error('[inbox-api] profile_contact: hire_order not stamped on thread', threadId, hoErr.message);
    } catch (err) {
      console.error('[inbox-api] profile_contact: hire order not created — filed as an enquiry:', (err as Error)?.message);
    }
  }

  const { error: msgErr } = await db.from('inbox_messages').insert({
    thread_id: threadId,
    sender_participant_id: customerParticipantId,
    body: message + hireSuffix,
    attachments: [],
    message_type: 'text',
    metadata: {
      channel: 'email',
      direction: 'incoming',
      source: 'public_profile',
      profile_user_id: toUserId,
      email_from: email,
      ...(serviceNames.length ? { services_requested: serviceNames } : {}),
      ...(hireOrder ? { order_id: hireOrder.order_id, invoice_id: hireOrder.invoice_id } : {}),
    },
  });
  if (msgErr) throw new HttpError(500, 'Could not deliver your message.');

  await db.from('inbox_threads').update({
    status: 'open',
    last_message_at: new Date().toISOString(),
    last_message_preview: message.replace(/\s+/g, ' ').slice(0, 140),
  }).eq('id', threadId);

  // Same event as before — the seeded "Hire Me Received" flow owns delivery, so an admin can
  // retarget it without a deploy. Only the destination changed: the bell now opens the
  // conversation itself instead of a screen that no longer exists.
  await emitFlowEvent('hire_me_received', {
    user_id: toUserId, to_user_id: toUserId, type: 'hire_me',
    workspace_id: workspaceId,
    title: hireOrder ? `New order ${hireOrder.internal_number} from ${name}` : `New hire request from ${name}`,
    body: hireOrder
      ? `${hireOrder.total.toFixed(2)} ${hireOrder.currency} — ${serviceNames.join(', ')}. Awaiting online payment.`
      : serviceNames.length ? `Interested in: ${serviceNames.join(', ')}` : message.slice(0, 100),
    action_url: `/inbox?thread=${threadId}`,
    thread_id: threadId,
    from_name: name, from_email: email, services_requested: serviceNames,
    ...(hireOrder
      ? { order_id: hireOrder.order_id, invoice_id: hireOrder.invoice_id, pay_url: hireOrder.pay_url, order_total: hireOrder.total, currency: hireOrder.currency }
      : {}),
    sent_at: new Date().toISOString(),
  }).catch(() => {});

  // The visitor gets the pay link back too — `pay_token` is deliberately not the whole story
  // (the URL is), and nothing internal beyond the numbers they will see on the pay page.
  return json({
    ok: true,
    ...(hireOrder
      ? {
        order: {
          order_id: hireOrder.order_id, invoice_id: hireOrder.invoice_id, internal_number: hireOrder.internal_number,
          total: hireOrder.total, currency: hireOrder.currency, document_type: hireOrder.document_type, pay_url: hireOrder.pay_url,
        },
      }
      : {}),
  });
}
