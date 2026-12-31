/** Is the connected account still the one the workspace connected? */
export type AccountIdentity = { ok: true; platformUserId: string | null } | { ok: false; error: string };

const handleOf = (v: unknown): string => String(v ?? '').trim().replace(/^@/, '').toLowerCase();

export function checkAccountIdentity(
  expected: { platform_user_id: string | null; handle: string | null },
  live: { platformUserId?: unknown; username?: unknown } | null,
): AccountIdentity {
  if (!live) return { ok: false, error: 'This account is no longer connected. Connect it again in Profile → Social Accounts, then send the post.' };
  const id = live.platformUserId == null || live.platformUserId === '' ? null : String(live.platformUserId);
  const now = handleOf(live.username);
  const same = expected.platform_user_id && id
    ? expected.platform_user_id === id
    : !handleOf(expected.handle) || handleOf(expected.handle) === now;
  if (same) return { ok: true, platformUserId: id };
  return {
    ok: false,
    error: `Nothing was sent. This connection now points to ${now ? `@${now}` : 'another account'}, not to ${expected.handle ? `@${handleOf(expected.handle)}` : 'the account you connected'}. Connect the right account again in Profile → Social Accounts.`,
  };
}
