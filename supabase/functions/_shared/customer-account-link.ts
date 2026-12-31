import { escapeHtml } from './html.ts';
import { emailNote, replyLink } from './email-parts.ts';

/** The customer's own account (#614): every document email carries it next to the document link. */
export function customerAccountUrl(email: string | null | undefined, workspaceId: string | null | undefined): string {
  const base = (Deno.env.get('PUBLIC_APP_URL') || 'https://app.materialshub.gr').replace(/\/$/, '');
  const params = new URLSearchParams();
  if (email) params.set('email', email.trim().toLowerCase());
  if (workspaceId) params.set('ws', workspaceId);
  const qs = params.toString();
  return `${base}/account${qs ? `?${qs}` : ''}`;
}

export function customerQuickLinksHtml(accountUrl: string, about: string): string {
  return emailNote(`${replyLink('Ask a Question', `Question about ${about}`)}${accountUrl
    ? ` &nbsp;·&nbsp; <a href="${escapeHtml(accountUrl)}">See All Your Quotes, Orders and Invoices</a>` : ''}`);
}

export function customerAccountLinkHtml(url: string): string {
  if (!url) return '';
  return emailNote(`All your quotes, orders, invoices and statement in one place: <a href="${escapeHtml(url)}">Your Account</a>`);
}
