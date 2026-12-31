import { fetchTextGuarded } from '../fetch-image.ts';

export interface PeppolListing { participant: string | null; acceptsInvoices: boolean }

export async function lookupPeppolDirectory(vat: string): Promise<PeppolListing> {
  const { text } = await fetchTextGuarded(
    `https://directory.peppol.eu/search/1.0/json?q=${encodeURIComponent(vat)}&rpc=5`,
    { maxBytes: 512 * 1024, timeoutMs: 15_000, headers: { Accept: 'application/json' } },
  );
  const body = JSON.parse(text) as { matches?: Array<{ participantID?: { scheme?: string; value?: string }; docTypes?: Array<{ value?: string }> }> };
  const m = (body.matches ?? []).find((x) => x.participantID?.value);
  return {
    participant: m ? `${m.participantID!.scheme}::${m.participantID!.value}` : null,
    acceptsInvoices: !!m?.docTypes?.some((d) => /Invoice-2::Invoice##.*poacc:billing:3\.0/.test(String(d.value ?? ''))),
  };
}
