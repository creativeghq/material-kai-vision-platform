import { supabase } from '@/integrations/supabase/client';

export interface ViberDevice { id: string; name: string; created_at: string; last_seen_at: string | null; last_message_at: string | null }
export interface ViberChat {
  id: string; title: string; is_hidden: boolean; last_message_at: string | null;
  last_message_preview: string | null; unread_count: number;
}
export interface ViberMessage { id: string; chat_id: string; body: string; received_at: string }

export const VIBER_INGEST_URL = `${process.env.SUPABASE_URL || ''}/functions/v1/viber-ingest`;
export const VIBER_PAGE = 100;

/** The macro checks in hourly, so three missed check-ins is a phone that stopped forwarding. */
const QUIET_AFTER_MS = 3 * 60 * 60 * 1000;
export type ViberDeviceState = 'waiting' | 'live' | 'quiet';
export function viberDeviceState(d: Pick<ViberDevice, 'last_seen_at'>, now = Date.now()): ViberDeviceState {
  if (!d.last_seen_at) return 'waiting';
  return now - new Date(d.last_seen_at).getTime() > QUIET_AFTER_MS ? 'quiet' : 'live';
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');

export const viberApi = {
  async devices(): Promise<ViberDevice[]> {
    const { data, error } = await supabase.from('viber_devices')
      .select('id, name, created_at, last_seen_at, last_message_at').order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  },
  async connect(name: string): Promise<{ device_id: string; key: string }> {
    const { data, error } = await supabase.rpc('viber_connect_device', { p_name: name });
    if (error) throw new Error(error.message);
    return data;
  },
  async disconnect(id: string): Promise<void> {
    const { error } = await supabase.from('viber_devices').delete().eq('id', id);
    if (error) throw new Error(error.message);
  },
  async chats(): Promise<ViberChat[]> {
    const { data, error } = await supabase.from('viber_chat_list')
      .select('id, title, is_hidden, last_message_at, last_message_preview, unread_count')
      .order('last_message_at', { ascending: false, nullsFirst: false }).limit(500);
    if (error) throw new Error(error.message);
    return data ?? [];
  },
  /** Newest page first from the server, returned oldest first for the transcript. */
  async messages(chatId: string, before?: string): Promise<ViberMessage[]> {
    let q = supabase.from('viber_messages').select('id, chat_id, body, received_at').eq('chat_id', chatId);
    if (before) q = q.lt('received_at', before);
    const { data, error } = await q.order('received_at', { ascending: false }).limit(VIBER_PAGE);
    if (error) throw new Error(error.message);
    return ((data ?? []) as ViberMessage[]).reverse();
  },
  /** Chats holding a message with these words. */
  async chatsMentioning(query: string): Promise<string[]> {
    const { data, error } = await supabase.from('viber_messages').select('chat_id')
      .ilike('body', `%${escapeLike(query)}%`).order('received_at', { ascending: false }).limit(500);
    if (error) throw new Error(error.message);
    return [...new Set(((data ?? []) as Array<{ chat_id: string }>).map((r) => r.chat_id))];
  },
  async markRead(chatId: string, upTo: string): Promise<void> {
    const { error } = await supabase.from('viber_chats').update({ last_read_at: upTo }).eq('id', chatId);
    if (error) throw new Error(error.message);
  },
  async setHidden(chatId: string, hidden: boolean): Promise<void> {
    const { error } = await supabase.from('viber_chats').update({ is_hidden: hidden }).eq('id', chatId);
    if (error) throw new Error(error.message);
  },
  async deleteChat(chatId: string): Promise<void> {
    const { error } = await supabase.from('viber_chats').delete().eq('id', chatId);
    if (error) throw new Error(error.message);
  },
};
