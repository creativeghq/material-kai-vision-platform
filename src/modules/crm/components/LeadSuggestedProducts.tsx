import React, { useCallback, useEffect, useState } from 'react';
import { Check, ImageOff, Loader2, Package, Search } from 'lucide-react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { HubEmptyState } from '@/components/core/hub';
import { crmLeadsService, type LeadProductSuggestion } from '@/services/crmLeadsService';

/** Catalogue products matching what the lead asked for; picked ones become the first lines of a new quote. */
export const LeadSuggestedProducts: React.FC<{
  leadId: string;
  canQuote: boolean;
  busy: boolean;
  onCreateQuote: (productIds: string[]) => void;
}> = ({ leadId, canQuote, busy, onCreateQuote }) => {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<LeadProductSuggestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);

  const search = useCallback(async (q?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await crmLeadsService.suggestProducts(leadId, q);
      setSuggestions(res.suggestions);
      if (q === undefined) setQuery(res.query);
      setPicked([]);
    } catch (e) {
      setSuggestions(null);
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [leadId]);

  useEffect(() => { void search(); }, [search]);

  const good = (suggestions ?? []).filter((s) => s.strength !== 'weak');
  const weak = (suggestions ?? []).filter((s) => s.strength === 'weak');

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const renderList = (list: LeadProductSuggestion[]) => (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {list.map((s) => {
        const on = picked.includes(s.product_id);
        return (
          <li key={s.product_id}>
            <button
              type="button"
              disabled={!canQuote}
              aria-pressed={on}
              onClick={() => toggle(s.product_id)}
              className={`flex w-full items-center gap-3 rounded-sm border p-2 text-left transition-colors ${on ? 'border-primary bg-primary/[0.08]' : 'border-hairline hover:bg-surface-hover'}`}
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-surface-sunken">
                {s.image_url
                  ? <img src={s.image_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                  : <ImageOff className="h-4 w-4 text-muted-foreground" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{s.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{s.sku ?? '—'}</span>
              </span>
              {on && <Check className="h-4 w-4 shrink-0 text-primary" />}
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle>Suggested Products</CardTitle>
          <CardDescription>From your catalogue, matched to what they asked for. Pick some to start a quote with them.</CardDescription>
        </div>
        {canQuote && (
          <Button size="sm" disabled={busy || picked.length === 0} onClick={() => onCreateQuote(picked)}>
            {picked.length ? `Create quote with ${picked.length}` : 'Create quote'}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void search(query); }}>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="What are they looking for?" className="pl-9" aria-label="Search the catalogue" />
          </div>
          <Button type="submit" variant="outline" disabled={loading || query.trim().length < 2}>Search</Button>
        </form>

        {loading ? (
          <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : error ? (
          <p className="py-4 text-sm text-[hsl(var(--error))]">Could not search the catalogue: {error}</p>
        ) : !suggestions || suggestions.length === 0 ? (
          <HubEmptyState icon={Package} title="No matching products" description="Nothing in your catalogue matched. Try other words, such as the brand or model." />
        ) : (
          <>
            {good.length > 0
              ? renderList(good)
              : <p className="text-sm text-muted-foreground">Nothing in your catalogue is a close match for this request.</p>}
            {weak.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                  {weak.length} weak {weak.length === 1 ? 'match' : 'matches'}: the closest products you have, probably not what they asked for
                </summary>
                <div className="mt-2">{renderList(weak)}</div>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
};
