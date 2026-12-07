import { escapeHtml } from './html.ts';

/** The customer's own account (#614): every document email carries it next to the document link. */
export function customerAccountUrl(email: string | null | undefined, workspaceId: string | null | undefined): string {
  const base = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '');
  const params = new URLSearchParams();
  if (email) params.set('email', email.trim().toLowerCase());
  if (workspaceId) params.set('ws', workspaceId);
  const qs = params.toString();
  return `${base}/account${qs ? `?${qs}` : ''}`;
}

export function customerAccountLinkHtml(url: string): string {
  return `<p style="margin:14px 0;color:#555;font-size:13px">All your quotes, orders, invoices and statement in one place: `
    + `<a href="${escapeHtml(url)}" style="color:#7a1f5c;font-weight:600">Your account »</a></p>`;
}
