// Buyer portal: a saved search's shareable matches page. The buyer opens /buyer/:token
// (no login), sees listings that match their criteria, favourites them, and requests viewings.
import React, { useCallback, useEffect, useState } from 'react';
import { formatMoney } from '@/utils/decimal';
import { useParams, Link } from 'react-router-dom';
import { Heart, CalendarPlus, Home, Loader2, Building2, ExternalLink } from 'lucide-react';
import { HubPhoneOpening } from '@/components/core/hub/HubPhoneOpening';
import { Button } from '@/components/core/ui/button';
import { Switch } from '@/components/core/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { realEstatePublic, type PublicListingCard } from '@/modules/real-estate/services/realEstateService';
import { getErrorMessage } from '@/utils/errorText';
import { humanizeLabel } from '@/utils/humanize';

const money = (n: number | null | undefined, ccy = 'EUR') => formatMoney(n, ccy || 'EUR', { decimals: 0, fallback: 'Price on Request' });

function criteriaSummary(c: Record<string, any>): string {
  const parts: string[] = [];
  if (c?.type) parts.push(humanizeLabel(String(c.type)));
  if (c?.transaction_type) parts.push(humanizeLabel(String(c.transaction_type)));
  if (c?.location) parts.push(String(c.location));
  if (c?.beds != null) parts.push(`${c.beds}+ beds`);
  if (c?.price_max != null) parts.push(`≤ ${money(Number(c.price_max))}`);
  return parts.join(' · ') || 'your saved search';
}

export default function BuyerPortalPage() {
  const { token } = useParams<{ token: string }>();
  const { toast } = useToast();
  const [data, setData] = useState<Awaited<ReturnType<typeof realEstatePublic.buyerPortal>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [favs, setFavs] = useState<Set<string>>(new Set());
  const [requested, setRequested] = useState<Set<string>>(new Set());
  // Match-alert opt-in. This portal is the buyer's ONLY surface — the flag it writes was previously
  // settable only by an agent inside the CRM, which meant the data subject could neither give nor
  // withdraw the consent that gates their own emails.
  const [alerts, setAlerts] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const d = await realEstatePublic.buyerPortal(token);
      setData(d); setFavs(new Set(d.favorites)); setAlerts(d.alerts_enabled === true);
    } catch (e) { setError((e as Error).message || 'This link is no longer active.'); }
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const toggleFav = async (id: string) => {
    if (!token) return;
    const on = !favs.has(id);
    setFavs((prev) => { const n = new Set(prev); on ? n.add(id) : n.delete(id); return n; });
    try { await realEstatePublic.buyerFavorite(token, id, on); }
    catch (error) { setFavs((prev) => { const n = new Set(prev); on ? n.delete(id) : n.add(id); return n; }); toast({ title: 'Could not update favourite', description: getErrorMessage(error), variant: 'destructive' }); }
  };
  const toggleAlerts = async (on: boolean) => {
    if (!token) return;
    setAlerts(on);
    try { await realEstatePublic.buyerSetConsent(token, on); toast({ title: on ? 'Match emails on' : 'Match emails off' }); }
    catch (e) { setAlerts(!on); toast({ title: 'Could not update', description: (e as Error).message, variant: 'destructive' }); }
  };
  const requestViewing = async (id: string) => {
    if (!token) return;
    try { await realEstatePublic.buyerRequestViewing(token, id); setRequested((prev) => new Set(prev).add(id)); toast({ title: 'Viewing requested', description: 'The agent will be in touch.' }); }
    catch (e) { toast({ title: 'Could not request', description: (e as Error).message, variant: 'destructive' }); }
  };

  if (error) return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="dashboard-card max-w-sm p-8 text-center"><Home className="mx-auto mb-3 h-8 w-8 text-muted-foreground" /><div className="text-sm text-muted-foreground">{error}</div></div>
    </div>
  );
  if (!data) return <div className="flex min-h-screen items-center justify-center bg-background"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-[1380px] px-4 py-8 sm:px-6">
        <div className="mb-6">
          <HubPhoneOpening icon={Building2} title="Your property matches" meta={[data.agency]} />
          {data.agency && <div className="hidden sm:flex items-center gap-1.5 text-base text-muted-foreground"><Building2 className="h-[18px] w-[18px] text-primary" /> {data.agency}</div>}
          <h1 className="mt-2 hidden sm:block text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">Your property matches</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{data.requirement.label || criteriaSummary(data.requirement.criteria)} · {data.listings.length} match{data.listings.length === 1 ? '' : 'es'}</p>
          <label className="mt-3 flex items-center gap-2.5 text-sm">
            <Switch checked={alerts} onCheckedChange={toggleAlerts} />
            <span className="text-muted-foreground">Email me when new properties match this search</span>
          </label>
        </div>

        {data.listings.length === 0 ? (
          <div className="dashboard-card p-12 text-center text-sm text-muted-foreground">
            {alerts ? "No matches right now — we'll email you when new listings fit your search." : 'No matches right now. Turn on match emails above and we’ll tell you when something fits.'}
          </div>
        ) : (
          <div className="grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {data.listings.map((l: PublicListingCard) => {
              const faved = favs.has(l.id);
              return (
                <div key={l.id} className="min-w-0">
                  <div className="relative aspect-[4/3] overflow-hidden rounded-xs bg-tile">
                    {l.cover_url ? <img src={l.cover_url} alt={l.title || 'Listing'} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center"><Home className="h-8 w-8 text-muted-foreground/40" /></div>}
                    <button onClick={() => toggleFav(l.id)} aria-label="Favourite" className="absolute right-2 top-2 rounded-sm bg-[hsl(var(--photo-label))] p-2 text-white hover:opacity-90">
                      <Heart className={`h-4 w-4 ${faved ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                  <div className="pt-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="truncate text-lg font-medium tabular-nums">{money(l.price, l.currency)}</div>
                      {l.bedrooms != null && <div className="shrink-0 text-xs text-muted-foreground">{l.bedrooms} bed</div>}
                    </div>
                    <div className="mt-0.5 truncate text-sm">{l.title || 'Listing'}</div>
                    {l.town && <div className="text-xs text-muted-foreground">{l.town}</div>}
                    <div className="mt-2 flex items-center gap-1.5">
                      {l.public_listing_token && (
                        <Button asChild size="sm" variant="outline" className="w-full"><Link to={`/p/${l.public_listing_token}`} target="_blank" className="flex-1"><ExternalLink className="mr-1 h-3.5 w-3.5" /> View</Link></Button>
                      )}
                      <Button size="sm" className="flex-1" disabled={requested.has(l.id)} onClick={() => requestViewing(l.id)}>
                        <CalendarPlus className="mr-1 h-3.5 w-3.5" /> {requested.has(l.id) ? 'Requested' : 'Viewing'}
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-8 text-center text-xs text-muted-foreground">Powered by your agent · listings update automatically</div>
      </div>
    </div>
  );
}
