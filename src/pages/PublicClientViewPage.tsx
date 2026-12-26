import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2, Box, Sun, Check, MessageSquare, FileText, Grid3x3, Pencil, Send, RefreshCw } from 'lucide-react';
import { RoomViewHotspots, type HotspotLayer, type HotspotPin } from '@/components/features/visualizer/RoomViewHotspots';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Card } from '@/components/core/ui/card';
import { supabase } from '@/integrations/supabase/client';
import { edgeErrorMessage } from '@/utils/edgeError';

/**
 * /cv/:token — public, unauthenticated viewer for a shared project Client View.
 *
 * Renders the deck PDF (the static sheets) plus the interactive blocks the PDF
 * can't carry: the scroll walkthrough, CSS lighting moods over the hero
 * render, a live FF&E table with pricing, and an inline approve/comment box.
 * Data + a fresh signed PDF URL come from the `client-view-public-share` edge
 * function, which validates the token and enforces public_share_enabled.
 */

interface CvSheet { id: string; sheet_type: string; title: string; }
interface CvFfeItem { room: string | null; name: string; dimensions: string | null; quantity: number; unit_price: number | null; line_total: number | null; }
interface CvFfe { currency: string; subtotal: number | null; vat_rate: number | null; vat_amount: number | null; grand_total: number | null; items: CvFfeItem[]; }
/** WS4 #285 — handover snag list. The edge function sends only `client_visible` snags. */
interface CvSnag { id: string; title: string; status: string; room: string | null; resolved: boolean; photo_urls: string[]; }

interface ClientViewData {
  id: string;
  title: string;
  project_name: string | null;
  cover: { title?: string; subtitle?: string; client_name?: string; cover_image_url?: string; date?: string };
  sheets: CvSheet[];
  pdf_url: string | null;
  /**
   * The arranged room, if the designer chose to show it (#259 Ph4).
   *
   * Carries no prices: what it costs is the FF&E section's job, and only when that was enabled.
   */
  room_plan?: {
    name: string | null;
    width_m: number;
    depth_m: number;
    items: Array<{
      id: string; name: string; x_m: number; y_m: number;
      rotation_deg: number; width_m: number; depth_m: number;
    }>;
    surfaces: Array<{ surface: string; name: string | null; area_m2: number }>;
  } | null;
  embed_lighting: boolean;
  embed_ffe: boolean;
  feedback_enabled: boolean;
  ffe: CvFfe | null;
  lighting_image_url: string | null;
  snags?: CvSnag[];
  /** Room views (#560): a picture with a pin per finished surface. */
  room_views?: Array<{ id: string; title: string; scene_name: string | null; image_url: string | null; layers: HotspotLayer[]; pins: HotspotPin[] }>;
  walkthrough?: WalkthroughPayload | null;
}

const LIGHTING_PRESETS: { label: string; filter: string }[] = [
  { label: 'Daylight', filter: 'none' },
  { label: 'Golden Hour', filter: 'sepia(0.25) saturate(1.25) hue-rotate(-10deg) brightness(1.05)' },
  { label: 'Overcast', filter: 'saturate(0.82) brightness(0.95) contrast(0.95)' },
  { label: 'Warm Evening', filter: 'brightness(0.82) sepia(0.2) saturate(1.1) hue-rotate(-15deg)' },
  { label: 'Night', filter: 'brightness(0.55) saturate(0.85) hue-rotate(205deg) contrast(1.05)' },
];

import { formatMoney as money } from '@/utils/decimal';
import { httpUrlOrNull } from '@/utils/safeUrl';
import type { WalkthroughPayload } from '@/components/features/scenestudio/ScrollWalkthrough';

const ScrollWalkthrough = lazy(() => import('@/components/features/scenestudio/ScrollWalkthrough'));
const ClientGallery = lazy(() => import('@/components/features/scenestudio/ClientGallery'));

export default function PublicClientViewPage() {
  const { token } = useParams<{ token: string }>();
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<ClientViewData | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [failed, setFailed] = useState(false);
  const [lightIdx, setLightIdx] = useState(0);

  // Feedback box
  const [authorName, setAuthorName] = useState('');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  // A question asked from a room-view pin is filed against that sheet.
  const [aboutSheetId, setAboutSheetId] = useState<string | null>(null);
  const feedbackRef = useRef<HTMLTextAreaElement>(null);

  const sessionId = useRef<string>(
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!token) { setLoading(false); setNotFound(true); return; }
      try {
        const { data, error } = await supabase.functions.invoke('moodboard-sheet-share', {
          body: { token, session_id: sessionId.current },
        });
        if (cancelled) return;
        const status = (error as { context?: { status?: number } } | null)?.context?.status;
        if (error && status !== 400 && status !== 404) { setFailed(true); return; }
        setView(data?.client_view ?? null);
        setNotFound(!!data?.not_found || !data?.client_view);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [token]);

  const sendFeedback = async (feedback: Record<string, unknown>) => {
    const { error } = await supabase.functions.invoke('moodboard-sheet-share', { body: { token, session_id: sessionId.current, feedback } });
    if (error) throw new Error(await edgeErrorMessage(error, 'Could not send right now. Please try again.'));
  };

  const submitFeedback = async (kind: 'comment' | 'approval' | 'change_request', status?: 'approved' | 'changes_requested') => {
    if (!token) return;
    setSubmitting(true);
    setSubmitted(null);
    setSendError(null);
    try {
      await sendFeedback({ kind, status, author_name: authorName || null, body: comment || null, sheet_id: aboutSheetId });
      setSubmitted(
        status === 'approved' ? 'Thanks — your approval has been sent to the designer.'
        : status === 'changes_requested' ? 'Thanks — your change request has been sent.'
        : 'Thanks — your comment has been sent.',
      );
      setComment('');
      setAboutSheetId(null);
    } catch (e) {
      setSendError(e instanceof Error ? e.message : 'Could not send right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (notFound || !view) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-6">
        <Card className="dashboard-card max-w-md w-full p-8 text-center">
          <FileText className="h-10 w-10 mx-auto mb-4 text-muted-foreground" />
          <h1 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight mb-2">{failed ? 'The presentation could not be loaded' : 'Presentation not available'}</h1>
          <p className="text-sm text-muted-foreground">
            {failed ? 'Something went wrong on our side or with your connection. The link itself may be fine.' : 'This link may have been disabled or has expired. Please ask your designer for an updated link.'}
          </p>
          {failed && <Button className="mt-4" variant="outline" onClick={() => window.location.reload()}><RefreshCw />Try again</Button>}
        </Card>
      </div>
    );
  }

  const coverTitle = view.cover?.title || view.title;

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="px-4 pt-7 sm:px-8">
        <div className="max-w-6xl mx-auto">
          {view.project_name && (
            <p className="mb-2 text-base text-muted-foreground">{view.project_name}</p>
          )}
          <h1 className="text-[length:var(--text-page-title)] font-[number:var(--title-weight)] leading-[1.05] tracking-[-0.035em]">{coverTitle}</h1>
          {view.cover?.subtitle && <p className="text-muted-foreground mt-1">{view.cover.subtitle}</p>}
          <div className="flex flex-wrap gap-x-6 gap-y-1 mt-3 text-sm text-muted-foreground">
            {view.cover?.client_name && <span>Prepared for <strong className="text-foreground">{view.cover.client_name}</strong></span>}
            {view.cover?.date && <span>{view.cover.date.slice(0, 10)}</span>}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-8 py-8 space-y-10">
        {/* Deck PDF */}
        {httpUrlOrNull(view.pdf_url) ? (
          <section>
            <div className="aspect-[1190/842] w-full rounded-xs border border-hairline overflow-hidden bg-muted">
              <iframe title="Presentation deck" src={httpUrlOrNull(view.pdf_url)!} className="w-full h-full" />
            </div>
            <div className="mt-3">
              <Button asChild variant="outline" size="sm">
                <a href={httpUrlOrNull(view.pdf_url)!} target="_blank" rel="noreferrer">
                  <FileText className="h-4 w-4" /> Download PDF
                </a>
              </Button>
            </div>
          </section>
        ) : (
          <Card className="dashboard-card p-6 text-sm text-muted-foreground">
            The presentation PDF is still being prepared. Please check back shortly.
          </Card>
        )}

        {(view.room_views ?? []).length > 0 && (
          <section>
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight flex items-center gap-2 mb-3"><Grid3x3 className="h-5 w-5 text-primary" /> Room Views</h2>
            <p className="mb-3 text-sm text-muted-foreground">Tap a number to see what is laid on that surface.</p>
            <div className="grid gap-6">
              {(view.room_views ?? []).map((rv) => (
                <div key={rv.id}>
                  <RoomViewHotspots
                    imageUrl={httpUrlOrNull(rv.image_url)}
                    alt={rv.title}
                    layers={rv.layers}
                    pins={rv.pins}
                    actions={view.feedback_enabled ? (layer) => (
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => {
                        setAboutSheetId(rv.id);
                        setComment(`About ${layer.product_name} on the ${layer.surface_label.toLowerCase()}: `);
                        setSubmitted(null);
                        feedbackRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        window.setTimeout(() => feedbackRef.current?.focus(), 300);
                      }}>
                        <MessageSquare className="h-3 w-3" />Ask about this
                      </Button>
                    ) : undefined}
                  />
                  <p className="mt-2 text-sm font-medium">{rv.title}</p>
                  <p className="text-xs text-muted-foreground">Each product is drawn from its face at its recorded size. A visualisation, not a photograph.</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* The arranged room (#259 Ph4). Drawn to scale from the same resolved footprints the
            planner uses, so what the client sees is what the designer laid out — not a redrawing
            with its own idea of how big a sofa is. */}
        {view.room_plan && view.room_plan.items.length > 0 && (() => {
          const plan = view.room_plan;
          const PAD = 16;
          const W = 640;
          const scale = Math.min(
            (W - PAD * 2) / plan.width_m,
            (420 - PAD * 2) / plan.depth_m,
          );
          const H = plan.depth_m * scale + PAD * 2;
          const ox = (W - plan.width_m * scale) / 2;
          const oy = PAD;
          return (
            <section>
              <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight flex items-center gap-2 mb-3">
                <Box className="h-5 w-5 text-primary" /> {plan.name || 'Room Plan'}
              </h2>
              <Card className="dashboard-card p-4">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Room Plan">
                  <rect
                    x={ox} y={oy} width={plan.width_m * scale} height={plan.depth_m * scale}
                    className="fill-muted/40 stroke-border" strokeWidth={1}
                  />
                  {plan.items.map((i) => (
                    <g
                      key={i.id}
                      transform={`translate(${ox + i.x_m * scale} ${oy + i.y_m * scale}) rotate(${i.rotation_deg})`}
                    >
                      <rect
                        x={-i.width_m * scale / 2} y={-i.depth_m * scale / 2}
                        width={i.width_m * scale} height={i.depth_m * scale}
                        rx={2} className="fill-primary/20 stroke-primary/60" strokeWidth={1}
                      />
                      <text textAnchor="middle" y={4} fontSize={10} className="fill-foreground">
                        {i.name.slice(0, 16)}
                      </text>
                    </g>
                  ))}
                </svg>
                <p className="mt-2 text-xs text-muted-foreground">
                  {plan.width_m} × {plan.depth_m} m, drawn to scale.
                </p>
                {plan.surfaces.length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
                    {plan.surfaces.map((f) => (
                      <li key={f.surface}>
                        <span className="capitalize">{f.surface.replace('_', ' ')}</span>
                        {f.name ? `: ${f.name}` : ''} — {f.area_m2.toFixed(1)} m²
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </section>
          );
        })()}

        {view.walkthrough && view.walkthrough.rooms.length > 0 && (
          <section>
            <h2 className="mb-1 flex items-center gap-2 text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight"><Box className="h-5 w-5 text-primary" /> Walk Through Your Design</h2>
            <p className="mb-3 text-sm text-muted-foreground">Scroll: the plan rises into your rooms, then the finished design. A schematic of the specified design, to scale.</p>
            <Suspense fallback={<div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>}>
              <ScrollWalkthrough
                data={view.walkthrough}
                onSendChoices={view.feedback_enabled ? (choice_ids, name) => sendFeedback({ kind: 'change_request', choice_ids, author_name: name || null }) : null}
              />
            </Suspense>
          </section>
        )}

        {view.walkthrough && (view.walkthrough.renders ?? []).length > 0 && (
          <Suspense fallback={null}><ClientGallery data={view.walkthrough} /></Suspense>
        )}

        {/* Lighting moods */}
        {view.embed_lighting && view.lighting_image_url && (
          <section>
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight flex items-center gap-2 mb-3"><Sun className="h-5 w-5 text-primary" /> See It Under Different Lighting</h2>
            <div className="rounded-xs border border-hairline overflow-hidden bg-muted">
              <img
                src={view.lighting_image_url}
                alt="Lighting preview"
                className="w-full object-cover transition-[filter] duration-500"
                style={{ filter: LIGHTING_PRESETS[lightIdx].filter }}
              />
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              {LIGHTING_PRESETS.map((p, i) => (
                <Button
                  key={p.label}
                  size="sm"
                  variant="outline"
                  aria-pressed={i === lightIdx}
                  className={i === lightIdx ? 'border-transparent bg-[hsl(var(--accent-soft))] text-[hsl(var(--accent-text))]' : undefined}
                  onClick={() => setLightIdx(i)}
                >
                  {p.label}
                </Button>
              ))}
            </div>
          </section>
        )}

        {/* Live FF&E */}
        {view.embed_ffe && view.ffe && view.ffe.items.length > 0 && (
          <section>
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight mb-3">Furniture, Fixtures &amp; Equipment</h2>
            <div className="table-frame table-scroll">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-table-head text-left font-semibold">
                      <th className="px-4 py-3">Room</th>
                      <th className="px-4 py-3">Item</th>
                      <th className="px-4 py-3">Dimensions</th>
                      <th className="px-4 py-3 text-right">Qty</th>
                      <th className="px-4 py-3 text-right">Unit</th>
                      <th className="px-4 py-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.ffe.items.map((it, i) => (
                      <tr key={i} className="border-b border-hairline">
                        <td className="p-3 text-muted-foreground">{it.room || '—'}</td>
                        <td className="p-3">{it.name}</td>
                        <td className="p-3 text-muted-foreground">{it.dimensions || '—'}</td>
                        <td className="p-3 text-right">{it.quantity}</td>
                        <td className="p-3 text-right">{money(it.unit_price, view.ffe!.currency)}</td>
                        <td className="p-3 text-right">{money(it.line_total, view.ffe!.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="text-right">
                      <td colSpan={5} className="p-3 text-muted-foreground">Subtotal</td>
                      <td className="p-3">{money(view.ffe.subtotal, view.ffe.currency)}</td>
                    </tr>
                    {view.ffe.vat_amount != null && (
                      <tr className="text-right">
                        <td colSpan={5} className="p-3 text-muted-foreground">VAT {view.ffe.vat_rate ? `(${view.ffe.vat_rate}%)` : ''}</td>
                        <td className="p-3">{money(view.ffe.vat_amount, view.ffe.currency)}</td>
                      </tr>
                    )}
                    <tr className="text-right font-semibold">
                      <td colSpan={5} className="p-3">Total</td>
                      <td className="p-3">{money(view.ffe.grand_total, view.ffe.currency)}</td>
                    </tr>
                  </tfoot>
                </table>
            </div>
          </section>
        )}

        {/* Handover snag list (WS4 #285) — only the snags the designer marked client-visible. */}
        {view.snags && view.snags.length > 0 && (
          <section>
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight mb-3">Outstanding Items</h2>
            <div className="divide-y divide-hairline border-y border-hairline">
              {view.snags.map((s) => (
                <div key={s.id} className="flex items-start gap-3 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={s.resolved ? 'text-muted-foreground line-through' : 'font-medium'}>{s.title}</p>
                      {s.room && <span className="text-xs text-muted-foreground">· {s.room}</span>}
                    </div>
                    {s.photo_urls.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {s.photo_urls.map((u, i) => (
                          <a key={u} href={u} target="_blank" rel="noreferrer">
                            {/* Names the link as well as the image — an empty alt left the client
                                view with a row of anonymous "link"s. */}
                            <img src={u} alt={`Snag photo ${i + 1}: ${s.title}`} loading="lazy" className="h-16 w-16 rounded-xs object-cover" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                  <Badge variant={s.resolved ? 'success' : 'warning'} className="shrink-0">{s.resolved ? 'Done' : 'In Progress'}</Badge>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Feedback / approval */}
        {view.feedback_enabled && (
          <section>
            <h2 className="text-[length:var(--text-section-title)] font-medium leading-tight tracking-tight flex items-center gap-2 mb-3"><MessageSquare className="h-5 w-5 text-primary" /> Your Feedback</h2>
            <Card className="dashboard-card p-5 space-y-3">
              {submitted && <p role="status" className="text-sm text-foreground flex items-center gap-2"><Check className="h-4 w-4" /> {submitted}</p>}
              {sendError && <p role="alert" className="text-sm text-destructive">{sendError}</p>}
                  <input
                    type="text"
                    value={authorName}
                    onChange={(e) => setAuthorName(e.target.value)}
                    placeholder="Your Name"
                    className="w-full rounded-sm border border-hairline bg-background px-3 py-2 text-sm"
                  />
                  <textarea
                    ref={feedbackRef}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Leave a comment, or note any changes you'd like…"
                    rows={3}
                    className="w-full rounded-sm border border-hairline bg-background px-3 py-2 text-sm"
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      disabled={submitting}
                      onClick={() => submitFeedback('approval', 'approved')}
                    >
                      <Check className="h-4 w-4" /> Approve presentation
                    </Button>
                    <Button
                      variant="outline"
                      disabled={submitting || !comment.trim()}
                      onClick={() => submitFeedback('change_request', 'changes_requested')}
                    >
                      <Pencil className="h-4 w-4" /> Request changes
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={submitting || !comment.trim()}
                      onClick={() => submitFeedback('comment')}
                    >
                      <Send className="h-4 w-4" /> Send comment
                    </Button>
                  </div>
            </Card>
          </section>
        )}

        <footer className="pt-4 pb-10 text-center text-xs text-muted-foreground">
          {view.sheets.length} sheet{view.sheets.length === 1 ? '' : 's'} · Prepared with Material Kai
        </footer>
      </main>
    </div>
  );
}
