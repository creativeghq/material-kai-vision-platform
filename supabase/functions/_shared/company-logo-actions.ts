/** The logo on a CRM company: found on its website, uploaded by a person, or removed. Stored as one print-ready PNG. */
import type { DbClient } from './supabase-client.ts';
import { HttpError } from './api-logger.ts';
import { domainOf } from './crm/identityCheck.ts';
import { fileBytes } from './warranty-files.ts';

const BUCKET = 'generation-images';
/** A page on someone else's site carries that site's logo. */
const NOT_THEIR_SITE = /(^|\.)(facebook|instagram|linkedin|twitter|x|tiktok|youtube|google|wikipedia|pinterest|vrisko|xo|skroutz|amazon|etsy)\.[a-z.]{2,6}$/;

export interface LogoCompany { id: string; workspace_id: string; website: string | null; logo_path: string | null; logo_origin: string | null }
export interface LogoResult { outcome: 'saved' | 'none_found' | 'no_website' | 'unreadable' | 'kept'; logo_path: string | null; message: string }

export async function loadLogoCompany(admin: DbClient, companyId: string): Promise<LogoCompany> {
  const { data, error } = await admin.from('crm_companies').select('id, workspace_id, website, logo_path, logo_origin').eq('id', companyId).maybeSingle();
  if (error) throw new Error(`crm_companies read failed: ${error.message}`);
  if (!data) throw new HttpError(404, 'not found');
  return data as LogoCompany;
}

async function store(admin: DbClient, company: LogoCompany, png: Uint8Array | null, origin: 'uploaded' | 'website' | 'removed' | null): Promise<string | null> {
  const path = png ? `company-logos/${company.workspace_id}/${company.id}/${crypto.randomUUID()}.png` : null;
  if (path && png) {
    const { error } = await admin.storage.from(BUCKET).upload(path, png, { contentType: 'image/png', upsert: false, cacheControl: '31536000' });
    if (error) throw new Error(`logo upload failed: ${error.message}`);
  }
  let write = admin.from('crm_companies')
    .update({ logo_path: path, logo_origin: origin, logo_checked_at: new Date().toISOString() })
    .eq('id', company.id).eq('workspace_id', company.workspace_id);
  // A search takes seconds: an upload or a removal made meanwhile wins.
  write = company.logo_origin === null ? write.is('logo_origin', null) : write.eq('logo_origin', company.logo_origin);
  const { data, error } = await write.select('id');
  const saved = !error && (data ?? []).length === 1;
  const stale = saved ? company.logo_path : path;
  if (stale) await admin.storage.from(BUCKET).remove([stale]);
  if (error) throw new Error(`crm_companies logo write failed: ${error.message}`);
  if (!saved) throw new HttpError(409, 'The logo was changed by someone else in the meantime.');
  return path;
}

/** `asked` means a person pressed the button; only then is a logo somebody chose or removed replaced. */
export async function findCompanyLogo(admin: DbClient, company: LogoCompany, asked: boolean): Promise<LogoResult> {
  if (!asked && (company.logo_origin === 'uploaded' || company.logo_origin === 'removed')) {
    return { outcome: 'kept', logo_path: company.logo_path, message: 'A person already decided the logo of this company.' };
  }
  const domain = domainOf(company.website);
  if (!company.website || !domain || NOT_THEIR_SITE.test(domain)) {
    return { outcome: 'no_website', logo_path: company.logo_path, message: 'Add the website of this company first. Its logo is read from there.' };
  }
  const { findLogo } = await import('./company-logo.ts');
  let found;
  try {
    found = await findLogo(company.website);
  } catch (e) {
    console.warn(`[company-logo] ${domain} could not be read:`, e instanceof Error ? e.message : e);
    const { error } = await admin.from('crm_companies').update({ logo_checked_at: new Date().toISOString() }).eq('id', company.id).eq('workspace_id', company.workspace_id);
    if (error) throw new Error(`crm_companies logo write failed: ${error.message}`);
    return { outcome: 'unreadable', logo_path: company.logo_path, message: `${domain} could not be read, so its logo is not known. Upload it instead.` };
  }
  if (!found) {
    // An automatic search runs because the website changed: the old site's logo is then not theirs.
    const path = asked ? company.logo_path : await store(admin, company, null, null);
    return { outcome: 'none_found', logo_path: path, message: `No logo that can be printed was found on ${domain}. Upload it instead.` };
  }
  return { outcome: 'saved', logo_path: await store(admin, company, found.png, 'website'), message: `Logo saved from ${domain}.` };
}

export async function uploadCompanyLogo(admin: DbClient, company: LogoCompany, body: Record<string, unknown>): Promise<LogoResult> {
  const { prepareLogo } = await import('./company-logo.ts');
  const logo = await prepareLogo(fileBytes(body)).catch(() => null);
  if (!logo) throw new HttpError(400, 'This image cannot be used as a logo. Choose a PNG, JPEG, WebP or SVG that can be read on white paper.');
  return { outcome: 'saved', logo_path: await store(admin, company, logo.png, 'uploaded'), message: 'Logo saved.' };
}

export async function removeCompanyLogo(admin: DbClient, company: LogoCompany): Promise<LogoResult> {
  return { outcome: 'saved', logo_path: await store(admin, company, null, 'removed'), message: 'Logo removed.' };
}
