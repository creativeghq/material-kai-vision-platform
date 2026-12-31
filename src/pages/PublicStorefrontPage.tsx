/**
 * Public online storefront at /store/:slug (no auth). Browse a workspace's published
 * products, add to cart, check out → a draft order + pay token → redirect to the existing
 * /pay/:token Stripe-Connect flow.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatMoney } from '@/utils/decimal';
import { useParams, useSearchParams } from 'react-router-dom';
import { Loader2, ShoppingCart, Plus, Minus, Trash2, Store, ArrowRight, Package, Wrench } from 'lucide-react';
import { HubPhoneOpening } from '@/components/core/hub/HubPhoneOpening';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { Input } from '@/components/core/ui/input';
import { Label } from '@/components/core/ui/label';
import { TurnstileWidget, type TurnstileHandle } from '@/components/features/turnstile/TurnstileWidget';
import { HubSegmented } from '@/components/core/hub/HubSegmented';
import { NoneYet } from '@/components/core/hub/NoneYet';
import {
  storefrontService,
  cartKey, parseCartKey,
  type StorefrontAddress, type StorefrontMeta, type StorefrontProduct, type StorefrontProductSafety, type StorefrontVariant,
} from '@/modules/finance/services/storefrontService';
import { priceStorefrontLine, storefrontCartTotals } from '@/modules/finance/storefrontCart';

const money = (n: number, ccy: string) => formatMoney(n, ccy || 'EUR');

const PublicStorefrontPage: React.FC = () => {
  const { slug } = useParams<{ slug: string }>();
  // `?product=<id>` is where an Inbox card's "View product" button lands: the store, opened
  // on that product. It is highlighted and scrolled to once the catalog has loaded.
  const [searchParams] = useSearchParams();
  const highlightId = searchParams.get('product');
  const [meta, setMeta] = useState<StorefrontMeta | null>(null);
  const [products, setProducts] = useState<StorefrontProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [phone, setPhone] = useState('');
  const [fulfilment, setFulfilment] = useState<'delivery' | 'pickup'>('delivery');
  const [address, setAddress] = useState<StorefrontAddress>({ street: '', number: '', postal: '', city: '' });
  const [checkingOut, setCheckingOut] = useState(false);
  // Null until the visitor passes the challenge. When the platform has no Turnstile configured
  // `meta.turnstile_site_key` is null, no widget renders, and the server accepts the checkout
  // without a token — the same fail-open ruling the rest of the public surface uses.
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstileRef = useRef<TurnstileHandle>(null);

  useEffect(() => {
    if (!slug) return;
    void (async () => {
      try {
        setLoading(true);
        const m = await storefrontService.getMeta(slug);
        setMeta(m);
        if (!m.enabled) { setError('This store is not open.'); return; }
        const p = await storefrontService.getProducts(slug);
        setProducts(p.products ?? []);
      } catch (e: any) {
        setError(e?.message ?? 'Could not load this store.');
      } finally {
        setLoading(false);
      }
    })();
  }, [slug]);

  useEffect(() => {
    if (!highlightId || !products.length) return;
    document.getElementById(`product-${highlightId}`)?.scrollIntoView({ block: 'center' });
  }, [highlightId, products]);

  const addOnArrival = searchParams.get('add') === '1';
  useEffect(() => {
    const target = products.find((p) => p.product_id === highlightId);
    if (!addOnArrival || !highlightId || !target || (target.variants?.length ?? 0) > 0) return;
    const key = cartKey(highlightId, null);
    setCart((c) => (c[key] ? c : { ...c, [key]: 1 }));
  }, [addOnArrival, highlightId, products]);

  const byId = useMemo(() => new Map(products.map((p) => [p.product_id, p])), [products]);
  const currency = products[0]?.currency ?? 'EUR';
  const cartLines = Object.entries(cart).filter(([, q]) => q > 0);
  const lineOf = (key: string): { p: StorefrontProduct; v: StorefrontVariant | null } | null => {
    const { product_id, variant_key } = parseCartKey(key);
    const p = byId.get(product_id);
    if (!p) return null;
    const v = variant_key ? p.variants?.find((x) => x.variant_key === variant_key) ?? null : null;
    if (variant_key && !v) return null;
    return { p, v };
  };
  const hasGoods = cartLines.some(([key]) => lineOf(key)?.p.item_type !== 'service');
  const total = storefrontCartTotals(cartLines.flatMap(([key, q]) => {
    const line = lineOf(key);
    if (!line) return [];
    const vatPct = Number(line.p.vat_percent ?? 0);
    const unitNet = line.v?.net_price ?? line.p.net_price
      ?? (line.v?.price ?? line.p.price) / (1 + vatPct / 100);
    return [priceStorefrontLine({ unitNet, vatPct, qty: q })];
  })).gross;

  const setQty = (id: string, delta: number) => setCart((c) => {
    const next = Math.max(0, (c[id] ?? 0) + delta);
    const copy = { ...c }; if (next === 0) delete copy[id]; else copy[id] = next; return copy;
  });
  const removeLine = (id: string) => setCart((c) => { const copy = { ...c }; delete copy[id]; return copy; });

  const checkout = async () => {
    if (!slug || cartLines.length === 0) return;
    if (!name.trim() || !email.trim() || !phone.trim()) { setError('Enter your name, email and phone to check out.'); return; }
    if (hasGoods && fulfilment === 'delivery' && (!address.street.trim() || !address.postal.trim() || !address.city.trim())) {
      setError('Enter the street, postcode and city for delivery.'); return;
    }
    setError(null); setCheckingOut(true);
    try {
      const res = await storefrontService.checkout(
        slug,
        cartLines.map(([key, qty]) => ({ ...parseCartKey(key), qty })),
        { name: name.trim(), email: email.trim(), phone: phone.trim(), note: note.trim() || undefined },
        { fulfilment, address: hasGoods && fulfilment === 'delivery' ? address : undefined },
        turnstileToken,
      );
      window.location.href = `${res.pay_url}?placed=1`;
    } catch (e: any) {
      setError(e?.message ?? 'Checkout failed. Please try again.');
      // A Turnstile token is single-use: whatever failed, the old one is now spent, so clear it
      // and re-arm the widget. Without this a retry sends a burnt token and fails the bot check
      // for a reason that has nothing to do with why the first attempt failed.
      setTurnstileToken(null);
      turnstileRef.current?.reset();
      setCheckingOut(false);
    }
  };

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center bg-background"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }
  if (error && !meta?.enabled) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="max-w-sm"><CardContent className="p-8 text-center">
          <Store className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">{error}</p>
        </CardContent></Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header>
        <div className="mx-auto max-w-[1380px] px-4 pt-4 sm:px-6 sm:pt-7">
          <HubPhoneOpening icon={Store} title={meta?.headline ?? ''} meta={[meta?.workspace_name]} />
          <div className="hidden items-center gap-2 text-base sm:flex text-muted-foreground"><Store className="h-[18px] w-[18px] text-primary" /> {meta?.workspace_name}</div>
          <h1 className="mt-2.5 hidden sm:block text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">{meta?.headline}</h1>
          {meta?.subheadline && <p className="mt-3 max-w-[34em] text-base">{meta.subheadline}</p>}
        </div>
      </header>

      <div className="mx-auto grid max-w-[1380px] grid-cols-1 gap-x-10 gap-y-6 px-4 py-7 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* Catalog */}
        <div>
          {products.length === 0 ? (
            <Card><CardContent className="p-10 text-center text-sm text-muted-foreground"><NoneYet>No products available right now.</NoneYet></CardContent></Card>
          ) : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3">
              {products.map((p) => {
                const variants = p.variants ?? [];
                const chosen = variants.find((v) => v.variant_key === picked[p.product_id]) ?? null;
                const shownPrice = chosen?.price ?? p.price;
                const shownImage = chosen?.image_url ?? p.image_url;
                const needsPick = variants.length > 0 && !chosen;
                return (
                <article
                  key={p.product_id}
                  id={`product-${p.product_id}`}
                  className={`min-w-0 rounded-xs ${p.product_id === highlightId ? 'ring-2 ring-primary ring-offset-4 ring-offset-background' : ''}`}
                >
                  <div className="aspect-square overflow-hidden rounded-xs bg-tile">
                    {shownImage
                      ? <img src={shownImage} alt={p.name} className="h-full w-full object-cover" loading="lazy" />
                      : <div className="flex h-full items-center justify-center text-muted-foreground">{p.item_type === 'service' ? <Wrench className="h-8 w-8" /> : <Package className="h-8 w-8" />}</div>}
                  </div>
                  <div className="pt-3">
                    <div className="line-clamp-2 text-base font-medium">{p.name}</div>
                    <div className="mt-1 text-sm font-semibold tabular-nums">{money(shownPrice, chosen?.currency ?? p.currency)}{(chosen?.unit ?? p.unit) ? <span className="text-muted-foreground">/{chosen?.unit ?? p.unit}</span> : ''}</div>
                    {variants.length > 0 && (
                      <div className="mt-2">
                        <Label htmlFor={`variant-${p.product_id}`} className="sr-only">Choose a variant of {p.name}</Label>
                        <select
                          id={`variant-${p.product_id}`}
                          className="h-8 w-full rounded-sm border border-hairline bg-background px-2 text-xs"
                          value={picked[p.product_id] ?? ''}
                          onChange={(e) => setPicked((s) => ({ ...s, [p.product_id]: e.target.value }))}
                        >
                          <option value="">Choose…</option>
                          {variants.map((v) => (
                            <option key={v.variant_key} value={v.variant_key}>{v.label} · {money(v.price, v.currency)}</option>
                          ))}
                        </select>
                      </div>
                    )}
                    {/* The visible label is short because the card is; the accessible name is not,
                        because "Add" repeated twenty times down a list says nothing. */}
                    <Button
                      size="sm" variant="outline" className="mt-2 w-full"
                      aria-label={`Add ${p.name}${chosen ? ` (${chosen.label})` : ''} to the cart`}
                      disabled={needsPick}
                      title={needsPick ? 'Choose a variant first' : undefined}
                      onClick={() => setQty(cartKey(p.product_id, chosen?.variant_key ?? null), 1)}
                    >
                      <Plus className="mr-1 h-3.5 w-3.5" /> Add
                    </Button>
                    <SafetyDisclosure safety={p.safety ?? null} />
                  </div>
                </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Cart */}
        <Card className="h-fit lg:sticky lg:top-4">
          <CardContent className="space-y-3 p-4">
            <h2 className="flex items-center gap-2.5 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight"><ShoppingCart className="h-5 w-5 text-primary" /> Your cart</h2>
            {cartLines.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">Add products to get started.</p>
            ) : (
              <>
                <div className="space-y-2">
                  {cartLines.map(([id, qty]) => {
                    const line = lineOf(id); if (!line) return null;
                    const { p, v } = line;
                    return (
                      <div key={id} className="flex items-center gap-2 text-sm">
                        <div className="min-w-0 flex-1">
                          <div className="truncate">{p.name}{v ? ` · ${v.label}` : ''}</div>
                          <div className="text-xs text-muted-foreground">{money(v?.price ?? p.price, v?.currency ?? p.currency)} × {qty}</div>
                        </div>
                        <div className="flex items-center gap-1">
                          {/* An icon-only control has no accessible name, so a screen reader
                              announces "button" three times per line. EAA Annex I IV(g)(ii). */}
                          <button type="button" aria-label={`Remove one ${p.name}`} className="rounded p-1 hover:bg-muted" onClick={() => setQty(id, -1)}><Minus className="h-3 w-3" /></button>
                          <span className="w-5 text-center">{qty}</span>
                          <button type="button" aria-label={`Add one ${p.name}`} className="rounded p-1 hover:bg-muted" onClick={() => setQty(id, 1)}><Plus className="h-3 w-3" /></button>
                          <button type="button" aria-label={`Remove ${p.name} from the cart`} className="rounded p-1 text-muted-foreground hover:text-destructive" onClick={() => removeLine(id)}><Trash2 className="h-3 w-3" /></button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-between border-t border-hairline pt-2 text-base font-semibold">
                  <span>Total</span><span>{money(total, currency)}</span>
                </div>
                <div className="space-y-2 border-t border-hairline pt-2">
                  {/* A placeholder is not a label: it disappears on focus and is not exposed
                      as one. Checkout is named in Annex I IV(g)(ii) specifically. */}
                  <div className="space-y-1">
                    <Label htmlFor="storefront-name" className="text-xs">Name</Label>
                    <Input id="storefront-name" autoComplete="name" className="h-9" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your Name" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="storefront-email" className="text-xs">Email</Label>
                    <Input id="storefront-email" autoComplete="email" className="h-9" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="storefront-phone" className="text-xs">Phone</Label>
                    <Input id="storefront-phone" autoComplete="tel" className="h-9" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} />
                  </div>
                  {hasGoods && (
                    <HubSegmented value={fulfilment} onChange={setFulfilment} aria-label="How you get your order"
                      options={[{ value: 'delivery', label: 'Delivery' }, { value: 'pickup', label: 'Pick Up' }]} />
                  )}
                  {hasGoods && fulfilment === 'delivery' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="storefront-street" className="text-xs">Street</Label>
                        <Input id="storefront-street" autoComplete="address-line1" className="h-9" value={address.street} onChange={(e) => setAddress({ ...address, street: e.target.value })} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="storefront-number" className="text-xs">Number</Label>
                        <Input id="storefront-number" autoComplete="off" className="h-9" value={address.number} onChange={(e) => setAddress({ ...address, number: e.target.value })} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="storefront-postal" className="text-xs">Postcode</Label>
                        <Input id="storefront-postal" autoComplete="postal-code" className="h-9" value={address.postal} onChange={(e) => setAddress({ ...address, postal: e.target.value })} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="storefront-city" className="text-xs">City</Label>
                        <Input id="storefront-city" autoComplete="address-level2" className="h-9" value={address.city} onChange={(e) => setAddress({ ...address, city: e.target.value })} />
                      </div>
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="storefront-note" className="text-xs">Note <span className="text-muted-foreground">(optional)</span></Label>
                    <Input id="storefront-note" className="h-9" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Ring the bell twice" maxLength={500} />
                  </div>
                </div>
                {meta?.turnstile_site_key && (
                  <div className="space-y-1">
                    <span className="font-semibold text-foreground text-xs">Bot Check</span>
                    <TurnstileWidget
                      ref={turnstileRef}
                      siteKey={meta.turnstile_site_key}
                      action="storefront_checkout"
                      onVerify={setTurnstileToken}
                      onExpired={() => setTurnstileToken(null)}
                      onError={() => setTurnstileToken(null)}
                    />
                  </div>
                )}
                {/* An error that is only a colour and a font size is not an identified one. */}
                {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
                <Button
                  className="w-full"
                  onClick={checkout}
                  // Only gated when a challenge is actually being shown.
                  disabled={checkingOut || (!!meta?.turnstile_site_key && !turnstileToken)}
                >
                  {checkingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
                  Checkout · {money(total, currency)}
                </Button>
                <p className="text-xs text-muted-foreground">Next, choose how to pay — by card or by bank transfer, where the seller offers it.</p>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {meta?.accessibility_statement && (
        <footer className="border-t border-hairline">
          <div className="mx-auto max-w-[1380px] px-4 py-6 sm:px-6">
            <h2 className="text-sm font-semibold">Accessibility</h2>
            <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">
              {meta.accessibility_statement}
            </p>
          </div>
        </footer>
      )}
    </div>
  );
};

/**
 * GPSR art. 19 on the offer itself.
 *
 * A <details> rather than a dialog: it is keyboard-operable and announced with no JavaScript,
 * which is the point of putting safety information behind a control at all.
 */
const SafetyDisclosure: React.FC<{ safety: StorefrontProductSafety | null }> = ({ safety }) => {
  if (!safety || safety.status === 'not_found' || safety.status === 'not_applicable') return null;
  const rp = safety.responsible_person;
  return (
    <details className="mt-2 text-xs text-muted-foreground">
      <summary className="cursor-pointer">Safety and manufacturer information</summary>
      <div className="mt-1 space-y-1">
        {(safety.warnings?.length ?? 0) > 0 && (
          <ul className="list-disc pl-4 font-medium text-foreground">
            {safety.warnings?.map((w) => <li key={w}>{w}</li>)}
          </ul>
        )}
        {safety.manufacturer?.name && (
          <p>
            Manufacturer: {safety.manufacturer.name}
            {safety.manufacturer.postal_address ? `, ${safety.manufacturer.postal_address}` : ''}
            {safety.manufacturer.email ? ` · ${safety.manufacturer.email}` : ''}
          </p>
        )}
        {rp && rp.source !== 'manufacturer_is_eu' && rp.name && (
          <p>
            Responsible person in the EU: {rp.name}
            {rp.postal_address ? `, ${rp.postal_address}` : ''}
            {rp.email ? ` · ${rp.email}` : ''}
          </p>
        )}
        {safety.product_identifier && (
          <p>Identifier: {safety.product_identifier}{safety.product_type ? ` · ${safety.product_type}` : ''}</p>
        )}
        {safety.accessibility_information && (
          <p>Accessibility: {safety.accessibility_information}</p>
        )}
      </div>
    </details>
  );
};

export default PublicStorefrontPage;
