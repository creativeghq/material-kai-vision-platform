import React, { Suspense, lazy, useEffect, useState } from 'react';
import { formatMoney } from '@/utils/decimal';
import { useParams } from 'react-router-dom';
import { Building2, MapPin, BedDouble, Bath, Ruler, Zap, Send, Loader2, CheckCircle2, ExternalLink } from 'lucide-react';
import { HubPhoneOpening } from '@/components/core/hub/HubPhoneOpening';
import { HubFigures } from '@/components/core/hub/HubFigures';
import { Button } from '@/components/core/ui/button';
import { Checkbox } from '@/components/core/ui/checkbox';
import { Input } from '@/components/core/ui/input';
import { Textarea } from '@/components/core/ui/textarea';
import { realEstatePublic, type PublicListing } from '@/modules/real-estate/services/realEstateService';

const ScrollWalkthrough = lazy(() => import('@/components/features/scenestudio/ScrollWalkthrough'));

// Public `/p/:token` listing page (anonymous). All content comes from the token-gated
// real-estate-public edge fn's toPublic() projection; rendered via JSX only (no HTML-string assembly).
const money = (n: number | null, ccy: string) => formatMoney(n, ccy || 'EUR', { decimals: 0, fallback: 'Price on Request' });

import { httpUrlOrNull } from '@/utils/safeUrl';
import { CustomFieldFactList } from '@/components/business/custom-fields/CustomFieldFacts';

/** Privacy-friendly embed URL for the two providers we support; anything else renders as a link.
 *  The id is constrained to [\w-] so the built URL can only point at the provider's player. */
function videoEmbedUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    if (host === 'youtu.be') {
      const id = u.pathname.slice(1).split('/')[0];
      return /^[\w-]{5,}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const id = u.pathname === '/watch' ? (u.searchParams.get('v') ?? '') : (u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)/)?.[1] ?? '');
      return /^[\w-]{5,}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const id = u.pathname.match(/(\d{6,})/)?.[1] ?? '';
      return id ? `https://player.vimeo.com/video/${id}` : null;
    }
    return null;
  } catch { return null; }
}

export default function PublicListingPage() {
  const { token = '' } = useParams();
  const [data, setData] = useState<PublicListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    realEstatePublic.getListing(token).then(setData).catch((e) => setError((e as Error).message || 'Listing not found'));
  }, [token]);

  if (error) return <Centered><Building2 className="mb-3 h-10 w-10 text-muted-foreground" /><p className="text-sm text-muted-foreground">{error}</p></Centered>;
  if (!data) return <Centered><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></Centered>;

  const l = data.listing;
  const desc = l.description_i18n?.en || l.description_i18n?.el || '';
  const photos = data.photos.filter((p) => p.url);
  const cover = photos[active] ?? photos[0];
  const location = [l.town, l.region, l.prefecture, l.country_code].filter(Boolean).join(', ');

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-[1380px] px-4 pb-7 sm:px-6 sm:pt-7">
        <div className={cover ? 'sm:hidden' : 'pt-4 sm:hidden'}>
          <HubPhoneOpening icon={Building2} image={cover?.url} title={l.title || 'Property listing'}
            meta={[`${money(l.price, l.currency)}${l.price_period ? `/${l.price_period}` : ''}`, location]} />
        </div>
        <div className="mb-6 max-sm:hidden">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">{l.title || 'Property listing'}</h1>
            <div className="text-2xl font-medium tabular-nums tracking-tight">{money(l.price, l.currency)}{l.price_period ? <span className="text-sm text-muted-foreground">/{l.price_period}</span> : null}</div>
          </div>
          {location && <p className="mt-1 flex items-center gap-1 text-sm text-muted-foreground"><MapPin className="h-3.5 w-3.5" /> {location}</p>}
        </div>

        {cover && (
          <div className="mb-6">
            <img src={cover.url!} alt={cover.caption ?? ''} className="hidden aspect-[16/9] max-h-[34rem] w-full rounded-xs object-cover sm:block" />
            {photos.length > 1 && (
              <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                {photos.map((p, i) => (
                  <button key={p.id} onClick={() => setActive(i)} aria-label={`Show photo ${i + 1} of ${photos.length}`} className={`h-16 w-24 shrink-0 overflow-hidden rounded-xs border-2 ${i === active ? 'border-primary' : 'border-transparent'}`}>
                    <img src={p.url!} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="grid gap-x-10 gap-y-7 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-7">
            <HubFigures
              aria-label="Property facts"
              figures={([
                { label: 'Beds', value: l.bedrooms, icon: BedDouble },
                { label: 'Baths', value: l.bathrooms, icon: Bath },
                { label: 'Built m²', value: l.area_built ?? l.plot_area, icon: Ruler },
                { label: 'Energy', value: l.energy_class, icon: Zap },
                { label: 'Type', value: l.property_type && <span className="capitalize">{l.property_type}</span> },
                { label: 'For', value: l.transaction_type && <span className="capitalize">{String(l.transaction_type).replace('_', ' ')}</span> },
              ]).filter((f) => f.value != null && f.value !== '')}
            />

            {desc && <div><h2 className="mb-2.5 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Description</h2><p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{desc}</p></div>}

            {httpUrlOrNull(l.video_url) && (videoEmbedUrl(l.video_url)
              ? <div><h2 className="mb-2.5 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Video</h2><iframe src={videoEmbedUrl(l.video_url)!} title="Property video" className="aspect-video w-full rounded-xs" allow="fullscreen; picture-in-picture" sandbox="allow-scripts allow-same-origin allow-presentation" /></div>
              : <Button asChild variant="outline"><a href={httpUrlOrNull(l.video_url)!} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-2 h-4 w-4" /> Watch Video</a></Button>)}

            {httpUrlOrNull(l.virtual_tour_url) && (
              <Button asChild variant="outline">
                <a href={httpUrlOrNull(l.virtual_tour_url)!} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-2 h-4 w-4" /> Open Virtual Tour</a>
              </Button>
            )}

            {Array.isArray(l.features) && l.features.length > 0 && (
              <div><h2 className="mb-2.5 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Features</h2>
                <div className="flex flex-wrap gap-2">{l.features.map((f: string) => <span key={f} className="rounded-xs bg-tile px-2.5 py-1 text-sm">{f}</span>)}</div>
              </div>
            )}

            {!!data.custom_fields?.length && (
              <div><h2 className="mb-2.5 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Details</h2><CustomFieldFactList fields={data.custom_fields} /></div>
            )}
          </div>

          <div><InquiryForm token={token} /></div>
        </div>

        {data.walkthrough && data.walkthrough.rooms.length > 0 && (
          <section className="mt-8">
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Walk Through the Home</h2>
            <p className="mb-3 text-sm text-muted-foreground">Scroll to move through the rooms, drawn to scale. Furniture and finishes show a possible design and are not part of the sale.</p>
            <Suspense fallback={<div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>}>
              <ScrollWalkthrough onSendChoices={null} data={data.walkthrough} />
            </Suspense>
          </section>
        )}
      </div>
    </div>
  );
}

const Centered: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">{children}</div>
);
const InquiryForm: React.FC<{ token: string }> = ({ token }) => {
  const [f, setF] = useState({ name: '', email: '', phone: '', message: '' });
  const [consent, setConsent] = useState(false);
  // Marketing opt-in is a SEPARATE, optional box, never pre-ticked and never bundled into the one
  // above — bundling would make the required processing consent not freely given. It is also the only
  // moment this is asked: the contact flag it feeds is what gates every match alert the buyer can get.
  const [marketing, setMarketing] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [err, setErr] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consent) { setErr('Please accept the privacy consent.'); return; }
    setState('sending'); setErr('');
    try { await realEstatePublic.inquire(token, { ...f, gdpr_consent: true, marketing_consent: marketing }); setState('sent'); }
    catch (e2) { setErr((e2 as Error).message || 'Could not send'); setState('error'); }
  };

  if (state === 'sent') return (
    <div className="rounded-[var(--radius-panel)] border border-hairline bg-tile p-6 text-center">
      <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-foreground" />
      <p className="text-sm font-medium">Thanks — your enquiry has been sent.</p>
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-3 rounded-[var(--radius-panel)] border border-hairline bg-card p-5 lg:sticky lg:top-4">
      <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight">Enquire about this property</h2>
      <Input required placeholder="Your Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      <Input required type="email" placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      <Input placeholder="Phone (optional)" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
      <Textarea rows={3} placeholder="Message" value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <Checkbox checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5"  />
        I consent to my details being used to respond to this enquiry.
      </label>
      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <Checkbox checked={marketing} onCheckedChange={(v) => setMarketing(v === true)} className="mt-0.5" />
        Optional — email me other properties that match what I’m looking for. You can unsubscribe at any time.
      </label>
      {err && <p className="text-xs text-destructive">{err}</p>}
      <Button type="submit" className="w-full" disabled={state === 'sending'}>{state === 'sending' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{state === 'sending' ? 'Sending…' : 'Send Enquiry'}</Button>
    </form>
  );
};
