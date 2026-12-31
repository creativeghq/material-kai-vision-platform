// deno-lint-ignore-file no-explicit-any
import { heldNumbers } from '../../_shared/channel-recurring-billing.ts';
import type { Db } from './context.ts';

/** The channel a caller named by number, else their default one, always WITHIN their workspaces. */
export async function resolveChannel(supabase: Db, workspaceIds: string[] | null, from?: string): Promise<any | null> {
  if (workspaceIds && workspaceIds.length === 0) return null;
  let query = supabase.from('messaging_channels').select('*').eq('channel_type', 'whatsapp');
  query = from ? query.eq('sender_id', from) : query.eq('is_active', true);
  if (workspaceIds) query = query.in('workspace_id', workspaceIds);

  const { data, error } = await query
    .order('is_default', { ascending: false }).order('created_at', { ascending: true }).limit(1);
  if (error) throw error;
  return data?.[0] ?? null;
}

export interface ChannelAccount {
  workspaceId: string;
  accountId: string;
  senderId: string;
  displayName?: string | null;
  /** What Zernio says; a number on a billing hold stays off whatever this is. */
  usable: boolean;
  /** Merged into what the row already holds. */
  config: Record<string, unknown>;
}

/** The one writer of a WhatsApp channel row. The config is MERGED: it also holds the read-receipt choice and the photo. */
export async function saveChannel(supabase: Db, a: ChannelAccount): Promise<{ channel: any; created: boolean }> {
  const { data: existing, error: readErr } = await supabase
    .from('messaging_channels').select('id, config, workspace_id').eq('zernio_account_id', a.accountId).maybeSingle();
  if (readErr) throw readErr;

  const row = {
    workspace_id: a.workspaceId,
    provider: 'zernio',
    sender_id: a.senderId,
    display_name: a.displayName || a.senderId,
    is_active: a.usable && !(await heldNumbers(supabase, a.workspaceId)).has(a.senderId),
    config: {
      ...(existing?.config ?? {}), ...a.config,
      zernio_account_id: a.accountId, display_phone_number: a.senderId,
    },
  };
  if (existing) {
    // A row moving here from another workspace cannot bring that workspace's default flag with it.
    const moved = existing.workspace_id !== a.workspaceId ? { is_default: false } : {};
    const { data, error } = await supabase.from('messaging_channels')
      .update({ ...row, ...moved, updated_at: new Date().toISOString() }).eq('id', existing.id).select().single();
    if (error) throw error;
    return { channel: data, created: false };
  }

  const { data, error } = await supabase.from('messaging_channels').insert({
    ...row,
    channel_type: 'whatsapp',
    zernio_account_id: a.accountId,
    is_default: !(await hasDefaultChannel(supabase, a.workspaceId)),
    daily_quota: 10000,
    max_send_rate: 100,
  }).select().single();
  if (error) throw error;
  return { channel: data, created: true };
}

async function hasDefaultChannel(supabase: Db, workspaceId: string): Promise<boolean> {
  const { count, error } = await supabase.from('messaging_channels').select('id', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId).eq('channel_type', 'whatsapp').eq('is_default', true);
  if (error) throw error;
  return (count ?? 0) > 0;
}
