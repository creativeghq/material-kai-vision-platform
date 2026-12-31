import { emailButton, emailHero, emailNote, emailPanel, type EmailIcon } from './email-parts.ts';
import { escapeHtml } from './html.ts';
import { timingSafeEqual } from './timing-safe.ts';

export interface AuthEmailPayload {
  user: { email?: string; new_email?: string };
  email_data: {
    token?: string; token_hash?: string; token_new?: string; token_hash_new?: string;
    redirect_to?: string; email_action_type: string;
  };
}

export interface AuthEmail { to: string; subject: string; html: string }

const MAX_SKEW_SECONDS = 300;

/** Standard Webhooks: HMAC-SHA256 over `id.timestamp.body`; secret is `v1,whsec_<base64>`. */
export async function verifyStandardWebhook(
  rawBody: string, headers: Headers, secret: string, nowSeconds = Date.now() / 1000,
): Promise<boolean> {
  const id = headers.get('webhook-id');
  const timestamp = headers.get('webhook-timestamp');
  const signature = headers.get('webhook-signature');
  if (!secret || !id || !timestamp || !signature) return false;
  if (!(Math.abs(nowSeconds - Number(timestamp)) <= MAX_SKEW_SECONDS)) return false;
  try {
    const keyBytes = Uint8Array.from(atob(secret.replace(/^v1,/, '').replace(/^whsec_/, '')), (c) => c.charCodeAt(0));
    if (keyBytes.length < 24) return false;
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`));
    const expected = `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`;
    return signature.split(' ').some((s) => timingSafeEqual(s, expected));
  } catch {
    return false;
  }
}

const COPY: Record<string, { subject: string; icon: EmailIcon; title: string; tagline: string; body: string; button: string }> = {
  signup: { subject: 'Confirm Your Email', icon: 'mail-check', title: 'Confirm your email', tagline: 'You are one step away', body: 'Thank you for signing up! Confirm this address and your account is open.', button: 'Confirm Email' },
  invite: { subject: 'You Have Been Invited', icon: 'user-plus', title: 'You have been invited', tagline: 'We are glad to have you', body: 'You have been invited to create an account.', button: 'Accept Invitation' },
  magiclink: { subject: 'Your Sign-In Link', icon: 'key-round', title: 'Sign in', tagline: 'Good to see you again', body: 'Use this link to sign in to your account.', button: 'Sign In' },
  recovery: { subject: 'Reset Your Password', icon: 'key-round', title: 'Reset your password', tagline: 'It takes less than a minute', body: 'We received a request to reset your password. Press the button to choose a new one.', button: 'Reset Password' },
  email_change: { subject: 'Confirm Your Email Change', icon: 'mail-check', title: 'Confirm your email change', tagline: 'Just to be sure it is you', body: 'Confirm the change of the email address on your account.', button: 'Confirm Change' },
};
const FALLBACK = { subject: 'Confirm Your Request', icon: 'shield-check' as const, title: 'Confirm your request', tagline: 'Just to be sure it is you', body: 'Use this link to continue.', button: 'Continue' };

const NOTICES: Record<string, string> = {
  password_changed_notification: 'The password of your account was changed.',
  email_changed_notification: 'The email address of your account was changed.',
  phone_changed_notification: 'The phone number of your account was changed.',
  identity_linked_notification: 'A new sign-in method was linked to your account.',
  identity_unlinked_notification: 'A sign-in method was removed from your account.',
  mfa_factor_enrolled_notification: 'Two-step verification was added to your account.',
  mfa_factor_unenrolled_notification: 'Two-step verification was removed from your account.',
};

function linkEmail(to: string, type: string, tokenHash: string, code: string | undefined, redirectTo: string | undefined, authUrl: string): AuthEmail {
  const copy = COPY[type] ?? FALLBACK;
  const url = new URL(`${authUrl.replace(/\/+$/, '')}/auth/v1/verify`);
  url.searchParams.set('token', tokenHash);
  url.searchParams.set('type', type);
  if (redirectTo) url.searchParams.set('redirect_to', redirectTo);
  const href = escapeHtml(url.toString());
  return {
    to,
    subject: copy.subject,
    html: `${emailHero(copy.icon, copy.title, copy.tagline)}<p>${copy.body}</p>`
      + emailButton(copy.button, url.toString(), true)
      + (code ? emailPanel(`<p>Or enter this code: <strong class="mk-code">${escapeHtml(code)}</strong></p>`) : '')
      + emailNote(`If the button does not work, open this link:<br><a href="${href}">${href}</a>`)
      + emailNote('If you did not ask for this, ignore this email.'),
  };
}

/** The emails one Auth event calls for. Throws when it carries nothing deliverable. */
export function buildAuthEmails({ user, email_data: d }: AuthEmailPayload, authUrl: string): AuthEmail[] {
  const type = d.email_action_type;
  const email = user.email ?? '';

  if (type in NOTICES) {
    if (!email) throw new Error(`${type}: no recipient`);
    return [{ to: email, subject: 'Your Account Was Changed', html: `${emailHero('shield-check', 'Your account was changed', 'We tell you every time, to keep it safe')}<p>${NOTICES[type]}</p><p>If this was not you, reset your password now.</p>` }];
  }

  if (type === 'reauthentication') {
    if (!email || !d.token) throw new Error('reauthentication: no recipient or code');
    return [{ to: email, subject: 'Your Verification Code', html: `${emailHero('shield-check', 'Your verification code', 'Just to be sure it is you')}${emailPanel(`<h1 class="mk-code">${escapeHtml(d.token)}</h1>`)}${emailNote('If you did not ask for this, ignore this email.')}` }];
  }

  if (type === 'email_change') {
    const next = user.new_email ?? '';
    if (!next) throw new Error('email_change: no new address');
    // GoTrue names these backwards: `token_hash_new` belongs to the CURRENT address.
    if (d.token_hash && d.token_hash_new) {
      if (!email) throw new Error('email_change: no current address');
      return [
        linkEmail(email, type, d.token_hash_new, d.token, d.redirect_to, authUrl),
        linkEmail(next, type, d.token_hash, d.token_new, d.redirect_to, authUrl),
      ];
    }
    const hash = d.token_hash || d.token_hash_new;
    if (!hash) throw new Error('email_change: no token');
    return [linkEmail(next, type, hash, d.token_new || d.token, d.redirect_to, authUrl)];
  }

  if (!email || !d.token_hash) throw new Error(`${type}: no recipient or token`);
  return [linkEmail(email, type, d.token_hash, d.token, d.redirect_to, authUrl)];
}
