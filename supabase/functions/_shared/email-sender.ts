/** Per-workspace email BYOK resolution (send.io or Resend) + send-cap enforcement. */

import type { LayoutBrand } from './email-layout.ts';
import { resolveSecret } from './secrets.ts';
import { ACTIVE_EMAIL_PROVIDER, EMAIL_PROVIDERS, EMAIL_PROVIDER_IDS, emailProviderOf } from './emailProviders.generated.ts';
import type { EmailProviderId, EmailProviderInfo } from './emailProviders.generated.ts';

// deno-lint-ignore no-explicit-any
type SupabaseLike = any;

export interface ResolvedEmailSender {
  apiKey: string;
  /** Who `apiKey` belongs to; every call made with it goes to `apiBase`. */
  provider: EmailProviderId;
  providerLabel: string;
  apiBase: string;
  fromEmail: string;
  fromName: string;
  /** Reply-To to apply as the default when the caller didn't set one. '' = none (reply to From). */
  replyTo: string;
  /**
   * `platform` is legitimate ONLY with no workspace or for our own ROOT one; `unconfigured`
   * is a tenant with incomplete BYOK, and the caller must refuse rather than send (#357 AE-1).
   */
  source: 'workspace' | 'platform' | 'unconfigured';
  /** Why there is no sender. Present only when `source === 'unconfigured'`. */
  reason?: string;
  /** Resolved here, not at the 22 call sites; a tenant never gets the operator's. */
  layoutHtml: string | null;
  brand: LayoutBrand;
}

const DEFAULT_DAILY_LIMIT = 300;

export const OPERATOR_BRAND_KEYS = [
  'default_from_email',
  'default_from_name',
  'default_reply_to',
  'default_layout_html',
  'brand_name',
  'brand_url',
  'brand_logo_url',
  'brand_logo_dark_url',
  'brand_footer_note',
] as const;

/** The footer's legal identity, from the sender's OWN finance_settings — never retyped. */
export async function businessLinesFor(
  supabase: SupabaseLike,
  workspaceId: string | null,
): Promise<string[]> {
  const cols = 'business_name, business_company_type, business_vat, business_gemi, business_address,'
    + ' business_street_number, business_postal_code, business_city, business_country,'
    + ' business_tax_office, business_phone';
  try {
    const q = supabase.from('finance_settings').select(cols);
    const { data } = workspaceId
      ? await q.eq('workspace_id', workspaceId).maybeSingle()
      : await q.eq('workspace_id', (await supabase.from('workspaces').select('id').eq('is_root', true).maybeSingle()).data?.id ?? '').maybeSingle();
    if (!data) return [];

    const clean = (x: unknown) => String(x ?? '').replace(/\s+/g, ' ').trim();
    const join = (parts: unknown[], sep: string) => parts.map(clean).filter(Boolean).join(sep);

    const name = join([data.business_name, data.business_company_type], ' ');
    const street = join([data.business_address, data.business_street_number], ' ');
    const place = join([data.business_postal_code, data.business_city], ' ');
    const where = join([street, place, data.business_country], ', ');
    const ids = join([
      data.business_vat ? `ΑΦΜ ${clean(data.business_vat)}` : '',
      data.business_tax_office ? `ΔΟΥ ${clean(data.business_tax_office)}` : '',
      data.business_gemi ? `ΓΕΜΗ ${clean(data.business_gemi)}` : '',
      clean(data.business_phone),
    ], ' · ');

    return [name, where, ids].filter(Boolean);
  } catch (_) {
    return []; // Not worth failing a send over; an absent block is visibly absent.
  }
}

const DESIGN_COLUMNS = 'layout_html, brand_url, brand_logo_url, brand_logo_dark_url, brand_color, brand_footer_note';

/** What a workspace's own mail looks like. Without a logo of its own it uses the company's. */
async function designFrom(
  supabase: SupabaseLike,
  workspaceId: string,
  cfg: Record<string, unknown> | null,
): Promise<{ layoutHtml: string | null; brand: LayoutBrand }> {
  const text = (v: unknown) => String(v ?? '').trim();
  const { data: fs } = await supabase.from('finance_settings')
    .select('business_name, business_logo_path').eq('workspace_id', workspaceId).maybeSingle();
  const companyLogo = fs?.business_logo_path
    ? supabase.storage.from('generation-images').getPublicUrl(fs.business_logo_path).data.publicUrl : '';
  const senderEmail = text(cfg?.from_email);
  const senderName = text(cfg?.from_name) || senderEmail || text(fs?.business_name);
  return {
    layoutHtml: text(cfg?.layout_html) || null,
    brand: {
      brandName: senderName,
      brandUrl: text(cfg?.brand_url),
      logoUrl: text(cfg?.brand_logo_url) || companyLogo,
      logoDarkUrl: text(cfg?.brand_logo_dark_url),
      brandColor: text(cfg?.brand_color),
      senderName,
      senderEmail,
      footerNote: text(cfg?.brand_footer_note),
      businessLines: await businessLinesFor(supabase, workspaceId),
      legalLinks: [],
    },
  };
}

export async function workspaceEmailDesign(supabase: SupabaseLike, workspaceId: string) {
  const { data: cfg } = await supabase.from('workspace_email_config')
    .select('from_email, from_name, ' + DESIGN_COLUMNS).eq('workspace_id', workspaceId).maybeSingle();
  return await designFrom(supabase, workspaceId, cfg);
}

interface PlatformIdentity {
  fromEmail: string;
  fromName: string;
  replyTo: string;
  layoutHtml: string | null;
  brandName: string;
  brandUrl: string;
  logoUrl: string;
  logoDarkUrl: string;
  footerNote: string;
}

/** The platform default sender + reply-to + brand, from global email_settings. */
async function platformSender(supabase: SupabaseLike): Promise<PlatformIdentity> {
  const v: Record<string, string> = {};
  try {
    const { data } = await supabase
      .from('email_settings')
      .select('setting_key, setting_value')
      .in('setting_key', [...OPERATOR_BRAND_KEYS]);
    for (const s of data ?? []) v[s.setting_key] = s.setting_value || '';
  } catch (_) { /* fall through to empty — caller fails loudly if no sender */ }

  const fromName = v.default_from_name || 'Material Kai';
  return {
    fromEmail: v.default_from_email || '',
    fromName,
    replyTo: v.default_reply_to || '',
    layoutHtml: v.default_layout_html || null,
    brandName: v.brand_name || fromName,
    brandUrl: v.brand_url || (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr'),
    logoUrl: v.brand_logo_url || '',
    logoDarkUrl: v.brand_logo_dark_url || '',
    footerNote: v.brand_footer_note || '',
  };
}

/**
 * The operator's own sending credential. The ACTIVE provider's secret wins; if only another
 * provider's secret is set (mid-migration) that one is used WITH ITS OWN apiBase, so mail keeps
 * flowing instead of sending one vendor's key to another vendor's API.
 */
export async function platformEmailCredential(
  supabase: SupabaseLike,
): Promise<{ provider: EmailProviderInfo; apiKey: string }> {
  const active = ACTIVE_EMAIL_PROVIDER;
  // Env first, then platform_secrets (the operator's admin-managed store) — see _shared/secrets.ts.
  const read = async (p: EmailProviderInfo) => ((await resolveSecret(supabase, p.platformKeyEnv)).value || '').trim();
  const activeKey = await read(active);
  if (activeKey) return { provider: active, apiKey: activeKey };
  for (const id of EMAIL_PROVIDER_IDS) {
    const p = EMAIL_PROVIDERS[id];
    if (p.id === active.id) continue;
    const k = await read(p);
    if (k) return { provider: p, apiKey: k };
  }
  return { provider: active, apiKey: '' };
}

/**
 * Resolve which provider key + sender to use for a send. Workspace BYOK wins (enabled + the
 * SELECTED provider's key + from_email); otherwise the platform default (the ACTIVE provider's operator key).
 */
export async function resolveWorkspaceEmailSender(
  supabase: SupabaseLike,
  workspaceId?: string | null,
): Promise<ResolvedEmailSender> {
  const platform = await platformEmailCredential(supabase);

  if (workspaceId) {
    const { data: cfg } = await supabase
      .from('workspace_email_config')
      .select('provider, resend_api_key, sendio_api_key, from_email, from_name, reply_to, enabled, ' + DESIGN_COLUMNS)
      .eq('workspace_id', workspaceId)
      .maybeSingle();
    const provider = emailProviderOf(cfg?.provider);
    const key = String(cfg?.[provider.keyColumn] ?? '').trim();
    const fromEmail = (cfg?.from_email ?? '').trim();
    if (cfg && cfg.enabled !== false && key && fromEmail) {
      const fromName = (cfg.from_name ?? '').trim() || fromEmail;
      return {
        apiKey: key,
        provider: provider.id,
        providerLabel: provider.label,
        apiBase: provider.apiBase,
        fromEmail,
        fromName,
        replyTo: (cfg.reply_to ?? '').trim(),
        source: 'workspace',
        ...(await designFrom(supabase, workspaceId, cfg)),
      };
    }
  }

  /** A TENANT NEVER FALLS BACK TO THE OPERATOR'S CREDENTIALS (#357 AE-1). */
  if (workspaceId) {
    const { data: ws } = await supabase
      .from('workspaces').select('is_root').eq('id', workspaceId).maybeSingle();
    if (ws?.is_root !== true) {
      const chosen = emailProviderOf(
        (await supabase.from('workspace_email_config').select('provider').eq('workspace_id', workspaceId).maybeSingle()).data?.provider,
      );
      return {
        apiKey: '',
        provider: chosen.id,
        providerLabel: chosen.label,
        apiBase: chosen.apiBase,
        fromEmail: '',
        fromName: '',
        replyTo: '',
        source: 'unconfigured',
        layoutHtml: null,
        brand: {
          brandName: '', brandUrl: '', logoUrl: '', logoDarkUrl: '',
          senderName: '', senderEmail: '', footerNote: '', businessLines: [], legalLinks: [],
        },
        reason: `This workspace has no verified email sender of its own. Add a ${chosen.label} API key `
          + 'and a verified From address in Profile → Keys. Mail is never sent from the platform '
          + "domain on a workspace's behalf.",
      };
    }
  }

  const p = await platformSender(supabase);
  const appBase = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/+$/, '');
  return {
    apiKey: platform.apiKey,
    provider: platform.provider.id,
    providerLabel: platform.provider.label,
    apiBase: platform.provider.apiBase,
    fromEmail: p.fromEmail,
    fromName: p.fromName,
    replyTo: p.replyTo,
    source: 'platform',
    layoutHtml: p.layoutHtml,
    brand: {
      brandName: p.brandName,
      brandUrl: p.brandUrl,
      logoUrl: p.logoUrl,
      logoDarkUrl: p.logoDarkUrl,
      senderName: p.fromName,
      senderEmail: p.fromEmail,
      footerNote: p.footerNote,
      businessLines: await businessLinesFor(supabase, null),
      legalLinks: [
        { label: 'Privacy Policy', url: `${appBase}/privacy` },
        { label: 'Terms of Service', url: `${appBase}/terms` },
      ],
    },
  };
}

export interface SendQuota {
  allowed: boolean;
  limit: number;
  used: number;
}

/**
 * Enforce the platform-controlled per-workspace daily send cap. Counts today's email_logs
 * for the workspace. No-op (always allowed) when no workspace context is supplied — system
 * sends (alerts, flows) carry no workspace and are not metered here.
 */
export async function checkWorkspaceSendQuota(
  supabase: SupabaseLike,
  workspaceId?: string | null,
): Promise<SendQuota> {
  if (!workspaceId) return { allowed: true, limit: Infinity, used: 0 };

  const [{ data: cfg }, { data: setting }, { count, error: countErr }] = await Promise.all([
    supabase.from('workspace_email_config').select('daily_send_limit').eq('workspace_id', workspaceId).maybeSingle(),
    supabase.from('system_settings').select('setting_value').eq('setting_key', 'email_workspace_daily_limit').maybeSingle(),
    supabase.from('email_logs').select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .gte('created_at', new Date(new Date().setHours(0, 0, 0, 0)).toISOString()),
  ]);

  const globalDefault = Number(setting?.setting_value) || DEFAULT_DAILY_LIMIT;
  const limit = cfg?.daily_send_limit != null ? Number(cfg.daily_send_limit) : globalDefault;

  // FAIL CLOSED. Never write `const used = count ?? 0` and drop `error`: if the email_logs
  // count fails for ANY reason, used=0, `0 < limit` holds, and the cap silently ceases to
  // exist. A quota that fails open is not a quota, and this is the PLATFORM-controlled cap a
  // tenant deliberately cannot raise (guard_workspace_email_limit). If we cannot count today's
  // sends, we cannot prove the tenant is under the cap, so we must not allow.
  if (countErr || count == null) {
    console.error('[email-sender] quota count failed — denying send (fail-closed):', countErr?.message);
    return { allowed: false, limit, used: limit };
  }

  return { allowed: count < limit, limit, used: count };
}
