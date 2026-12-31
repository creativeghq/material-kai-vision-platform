import { supabase } from '@/integrations/supabase/client';

type Read = PromiseLike<{ data: unknown; error: unknown }>;
const PAGE = 1000;

/** Every row of a query: one request stops at the server's row cap. `build` needs a unique last sort key. */
export async function pageAll<T>(build: (from: number, to: number) => Read): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

/** Rows for a long id list, read in pieces: a few thousand ids in one `in()` overflow the URL. */
export async function inChunks<T>(ids: string[], read: (chunk: string[]) => Read): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await read(ids.slice(i, i + 150));
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

type PartyRef = { companyId?: string | null; contactId?: string | null };
type NamedContact = { id: string; name: string | null; first_name: string | null; last_name: string | null };

/** Display names for a set of parties, as a lookup: company first, then contact, else null. */
export async function readPartyNames(parties: PartyRef[]): Promise<(party: PartyRef) => string | null> {
  const unique = (ids: Array<string | null | undefined>) => [...new Set(ids.filter(Boolean))] as string[];
  const [companies, contacts] = await Promise.all([
    inChunks<{ id: string; name: string | null }>(unique(parties.map((p) => p.companyId)),
      (ids) => supabase.from('crm_companies').select('id, name').in('id', ids)),
    inChunks<NamedContact>(unique(parties.map((p) => p.contactId)),
      (ids) => supabase.from('crm_contacts').select('id, name, first_name, last_name').in('id', ids)),
  ]);
  const company = new Map(companies.map((c) => [c.id, c.name]));
  const contact = new Map(contacts.map((c) => [c.id, c.name || [c.first_name, c.last_name].filter(Boolean).join(' ') || null]));
  return ({ companyId, contactId }) =>
    (companyId ? company.get(companyId) : contactId ? contact.get(contactId) : null) ?? null;
}
