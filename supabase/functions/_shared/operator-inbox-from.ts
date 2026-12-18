import type { DbClient } from './supabase-client.ts';

/** Operator-only: send Inbox replies FROM `<handle>@<email_settings.inbox_from_domain>`; unset = platform From. */
export async function operatorInboxFrom(
  db: DbClient, workspaceId: string, ourMailbox: string,
): Promise<{ from: string; fromName: string | null } | null> {
  const [{ data: ws }, { data: setting }] = await Promise.all([
    db.from('workspaces').select('is_root').eq('id', workspaceId).maybeSingle(),
    db.from('email_settings').select('setting_value').eq('setting_key', 'inbox_from_domain').maybeSingle(),
  ]);
  const domain = String((setting as { setting_value?: unknown } | null)?.setting_value ?? '').trim().toLowerCase();
  const local = ourMailbox.split('@')[0];
  if ((ws as { is_root?: boolean } | null)?.is_root !== true || !domain || !local) return null;
  const { data: addr } = await db.from('user_email_addresses').select('user_id').eq('full_address', ourMailbox).maybeSingle();
  const userId = (addr as { user_id?: string } | null)?.user_id;
  const { data: profile } = userId
    ? await db.from('user_profiles').select('full_name').eq('user_id', userId).maybeSingle()
    : { data: null };
  return { from: `${local}@${domain}`, fromName: (profile as { full_name?: string } | null)?.full_name?.trim() || null };
}
