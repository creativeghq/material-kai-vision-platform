import type { DbClient } from '../_shared/supabase-client.ts';
import { HttpError } from '../_shared/api-logger.ts';

/** Days of leave in a range: Mon to Fri, less the public holidays of the business's own country. */
export async function workingDaysInclusive(db: DbClient, workspaceId: string, from: string, to: string): Promise<number> {
  const { data, error } = await db.rpc('hr_working_days', { p_workspace_id: workspaceId, p_from: from, p_to: to });
  if (error || typeof data !== 'number') throw new HttpError(400, 'Could not count the working days. Check the two dates.');
  return data;
}
