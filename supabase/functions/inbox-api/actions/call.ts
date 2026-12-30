import type { DbClient } from '../../_shared/supabase-client.ts';
import type { Json } from '../lib/config.ts';

export interface InboxCall {
  db: DbClient;
  userId: string;
  action: string;
  payload: Json;
  /** The same connection with row security applied as the caller. */
  asUser?: DbClient | null;
  operator: boolean;
}
