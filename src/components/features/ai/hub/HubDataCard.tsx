import { countOf } from '@/utils/countOf';
import React from 'react';
import { CatalogExtractionCandidatesCard } from '@/components/features/ai/CatalogExtractionCandidatesCard';
import { CatalogImageCandidatesCard } from '@/components/features/ai/CatalogImageCandidatesCard';
import { SEOResearchCard } from '@/components/features/ai/SEOResearchCard';
import { SEOGenericCard } from '@/components/features/ai/SEOGenericCard';
import { formatDate } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import { safeHref } from '@/utils/safeUrl';
import type { Message } from '@/components/features/ai/hub/hubTypes';
import type { Hub } from '@/components/features/ai/hub/useAgentHub';
import { NoneYet } from '@/components/core/hub/NoneYet';

// Bespoke "data cards" (jobs / sourcing / POs / mentions / SEO / catalog). Extracted so the
// SAME markup renders on the canvas AND inline. The trailing markdown content stays in
// the chat stream; this returns only the card body.
export const renderDataCardBody = (h: Hub, message: Message): React.ReactNode => {
  if (message.jobFindingsData) {
    return (
      <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
        <div className="flex items-center justify-between mb-1">
          <div>
            <div className="text-xs text-muted-foreground">{message.jobFindingsData.discovered_at_window === 'last_24h' ? 'Daily job digest · last 24 hours' : `Recent matches · ${message.jobFindingsData.discovered_at_window}`}</div>
            <div className="text-sm font-medium mt-0.5">{message.jobFindingsData.tracked_job_label || 'Job findings'}</div>
          </div>
          <div className="text-2xl font-light text-foreground">
            {message.jobFindingsData.listings.length}
            <span className="text-xs text-muted-foreground ml-1">{message.jobFindingsData.listings.length === 1 ? 'match' : 'matches'}</span>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground mb-3">New roles matching this saved search. Open one to apply, or flag a bad fit so future digests get sharper.</p>
        {message.jobFindingsData.listings.length === 0 ? (
          <div className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
            No new matches in this window — nothing to review yet. I'll keep watching and surface fresh roles as they appear.
          </div>
        ) : (
        <div className="space-y-2">
          {message.jobFindingsData.listings.slice(0, 8).map((l, idx) => (
            <div key={l.id || `${idx}-${l.url}`} className="bg-muted/40 rounded-md p-2.5 border border-border">
              <div className="flex items-start justify-between gap-2">
                <a
                  href={safeHref(l.url)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm font-medium text-primary hover:underline inline-flex items-start gap-1 min-w-0"
                >
                  <span className="line-clamp-1">{l.title || '(untitled role)'}</span>
                </a>
                {l.id && (
                  <button
                    type="button"
                    title="Wrong match? Tell the classifier"
                    onClick={async () => {
                      const reason = window.prompt(
                        `Why is "${l.title || 'this listing'}" a wrong match?`,
                        '',
                      );
                      if (reason === null) return;
                      try {
                        const { jobResearchService } = await import('@/services/jobResearchService');
                        await jobResearchService.correctMatch(l.id!, 'mismatch', reason || undefined);
                        window.alert('Thanks — the classifier will mirror this judgment on the next refresh.');
                      } catch (e: unknown) {
                        window.alert('Failed to record correction: ' + String(e));
                      }
                    }}
                    className="text-[11px] text-muted-foreground hover:text-red-600 dark:hover:text-red-400 shrink-0 px-1"
                  >
                    ⚠ wrong fit
                  </button>
                )}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                <span>{l.company || 'Company not listed'}</span>
                {l.location && <span>· {l.location}</span>}
                {l.is_remote && <span className="text-emerald-600 dark:text-emerald-400">· Remote</span>}
                {(l.salary_min || l.salary_max) && (
                  <span>
                    · {l.salary_currency || ''}
                    {l.salary_min ? formatNumber(l.salary_min) : ''}
                    {l.salary_min && l.salary_max ? '–' : ''}
                    {l.salary_max ? formatNumber(l.salary_max) : (l.salary_min ? '+' : '')}
                  </span>
                )}
                {l.source && <span className="text-muted-foreground/70">· via {l.source.replace(/_/g, ' ')}</span>}
                {l.employment_type && <span className="bg-muted border border-border rounded-full px-2 py-0.5 text-[10px]">{l.employment_type.replace(/_/g, ' ')}</span>}
                {l.posted_at && <span>· {formatDate(l.posted_at)}</span>}
              </div>
              {(l.seniority || l.description_excerpt || l.match_note) && (
                <details className="group mt-1.5">
                  <summary className="cursor-pointer list-none text-[11px] text-primary hover:underline">Details</summary>
                  <div className="mt-1 space-y-1 text-xs">
                    {l.seniority && (
                      <span className="inline-block bg-muted border border-border rounded-full px-2 py-0.5 text-[10px] capitalize">{l.seniority}</span>
                    )}
                    {l.description_excerpt && (
                      <p className="text-muted-foreground leading-relaxed whitespace-pre-wrap">{l.description_excerpt}</p>
                    )}
                    {l.match_note && (
                      <p className="text-muted-foreground"><span className="text-foreground">Why it matched:</span> {l.match_note}</p>
                    )}
                  </div>
                </details>
              )}
            </div>
          ))}
          {message.jobFindingsData.listings.length > 8 && (
            <div className="text-xs text-muted-foreground text-center pt-1">
              + {message.jobFindingsData.listings.length - 8} more
            </div>
          )}
        </div>
        )}
        <div className="text-[11px] text-muted-foreground mt-3">
          Tip: ask "show me the rest" or "find more like #2" to dig in.
        </div>
      </div>
    );
  }
  if (message.sourcingOptionsData) {
    const so = message.sourcingOptionsData;
    const sell = so.result?.sell_price;
    const warehouseOpts: any[] = so.result?.options?.warehouse || [];
    const inboundOpts: any[] = so.result?.options?.inbound_po || [];
    const supplierOpts: any[] = so.result?.options?.supplier || [];
    const hasMarketplace = so.counts?.marketplace != null;
    return (
      <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
        <div className="text-xs text-muted-foreground mb-0.5">
          Supply options · quantity {so.quantity}
          {sell?.final_sell != null && (
            <span> · sell ref {sell.final_sell} {sell.currency || ''}</span>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground mb-2">Where this quantity can be filled from — stock already on hand, units already inbound on a PO, or suppliers to order from.</p>
        <div className={`grid ${hasMarketplace ? 'grid-cols-4' : 'grid-cols-3'} gap-3 text-center`}>
          <div className="bg-muted/40 border border-border rounded-md py-2"><div className="text-2xl font-medium text-foreground">{so.counts?.warehouse ?? 0}</div><div className="text-[11px] text-muted-foreground">In warehouse</div></div>
          <div className="bg-muted/40 border border-border rounded-md py-2"><div className="text-2xl font-medium text-foreground">{so.counts?.inbound_po ?? 0}</div><div className="text-[11px] text-muted-foreground">Inbound on PO</div></div>
          <div className="bg-muted/40 border border-border rounded-md py-2"><div className="text-2xl font-medium text-foreground">{so.counts?.supplier ?? 0}</div><div className="text-[11px] text-muted-foreground">Order from supplier</div></div>
          {hasMarketplace && (
            <div className="bg-muted/40 border border-border rounded-md py-2"><div className="text-2xl font-medium text-foreground">{so.counts?.marketplace ?? 0}</div><div className="text-[11px] text-muted-foreground">Marketplace</div></div>
          )}
        </div>
        {warehouseOpts.length > 0 && (
          <details className="group rounded-lg border border-border bg-muted/40 mt-3">
            <summary className="cursor-pointer list-none px-2.5 py-2 text-sm flex items-center justify-between gap-2">
              <span className="font-medium">In warehouse</span>
              <span className="text-xs text-muted-foreground">{warehouseOpts.length} location{warehouseOpts.length === 1 ? '' : 's'}</span>
            </summary>
            <div className="px-2.5 pb-2.5 pt-0.5 space-y-1 text-xs">
              {warehouseOpts.map((w: any, i: number) => (
                <div key={i} className="flex justify-between gap-2 border-t border-border/60 pt-1 first:border-0 first:pt-0">
                  <span>{w.warehouse_name || 'Warehouse'}</span>
                  <span className="text-muted-foreground text-right">
                    {w.available_qty != null ? `${w.available_qty} free` : ''}
                    {w.covers_destination ? ` · ${w.covers_destination}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}
        {inboundOpts.length > 0 && (
          <details className="group rounded-lg border border-border bg-muted/40 mt-2">
            <summary className="cursor-pointer list-none px-2.5 py-2 text-sm flex items-center justify-between gap-2">
              <span className="font-medium">Inbound on PO</span>
              <span className="text-xs text-muted-foreground">{inboundOpts.length} order{inboundOpts.length === 1 ? '' : 's'}</span>
            </summary>
            <div className="px-2.5 pb-2.5 pt-0.5 space-y-1 text-xs">
              {inboundOpts.map((p: any, i: number) => (
                <div key={i} className="flex justify-between gap-2 border-t border-border/60 pt-1 first:border-0 first:pt-0">
                  <span>{p.order_number || (p.order_id ? `PO #${String(p.order_id).slice(0, 8)}` : 'PO')}</span>
                  <span className="text-muted-foreground text-right">
                    {p.uncommitted_qty != null ? `${p.uncommitted_qty} inbound` : ''}
                    {p.expected_at ? ` · ETA ${formatDate(p.expected_at)}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}
        {supplierOpts.length > 0 && (
          <div className="mt-3 space-y-1">
            <div className="text-[11px] text-muted-foreground">Suppliers who can fulfil (★ = preferred), with unit cost and lead time:</div>
            {supplierOpts.slice(0, 5).map((s: any, i: number) => (
              <div key={i} className="flex justify-between gap-2 text-xs bg-muted/40 border border-border rounded-md px-2.5 py-1.5">
                <span>{s.supplier_name || 'Supplier'}{s.is_preferred ? ' ★' : ''}</span>
                <span className="text-muted-foreground text-right">
                  {s.cost != null ? `${s.cost} ${s.currency || ''}` : 'price on request'}
                  {s.lead_time_days != null ? ` · ${s.lead_time_days}d lead` : ''}
                  {s.moq != null ? ` · MOQ ${s.moq}${s.meets_moq === false ? ' (short)' : ''}` : ''}
                  {s.availability ? ` · ${s.availability}` : ''}
                  {s.valid_until ? ` · until ${formatDate(s.valid_until)}` : ''}
                </span>
              </div>
            ))}
            {supplierOpts.length > 5 && (
              <div className="text-xs text-muted-foreground text-center pt-1">+ {supplierOpts.length - 5} more</div>
            )}
          </div>
        )}
      </div>
    );
  }
  if (message.purchaseOrderCreatedData) {
    return (
      <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
        <div className="text-xs text-muted-foreground mb-2">Sourcing committed</div>
        <div className="text-sm text-foreground">Created {message.purchaseOrderCreatedData.purchase_orders_created} draft purchase order{message.purchaseOrderCreatedData.purchase_orders_created === 1 ? '' : 's'} and reserved {message.purchaseOrderCreatedData.allocations_created} allocation{message.purchaseOrderCreatedData.allocations_created === 1 ? '' : 's'} of stock.</div>
        {(message.purchaseOrderCreatedData.orders || []).length > 0 && (
          <div className="mt-3 space-y-1">
            {message.purchaseOrderCreatedData.orders.map((o, i) => (
              <div key={o.order_id || i} className="flex justify-between gap-2 text-xs bg-muted/40 border border-border rounded-md px-2.5 py-1.5">
                <span className="text-muted-foreground">Draft PO {o.order_id ? `#${String(o.order_id).slice(0, 8)}` : `#${i + 1}`}</span>
                <span className="text-foreground">{o.subtotal_net != null ? o.subtotal_net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'}</span>
              </div>
            ))}
          </div>
        )}
        <p className="text-[11px] text-muted-foreground mt-2">The POs are still drafts — review and send them to the supplier when you're ready.</p>
      </div>
    );
  }
  if (message.purchaseOrderSentData) {
    return (
      <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
        <div className="text-xs text-muted-foreground mb-2">Purchase order sent to the supplier</div>
        <div className="space-y-1 text-sm text-foreground">
          <div><span className="text-muted-foreground">PO number:</span> {message.purchaseOrderSentData.order_number}</div>
          {message.purchaseOrderSentData.recipient && <div><span className="text-muted-foreground">Sent to:</span> {message.purchaseOrderSentData.recipient}</div>}
          {message.purchaseOrderSentData.pdf_url && <a href={safeHref(message.purchaseOrderSentData.pdf_url)} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">Open PDF</a>}
        </div>
      </div>
    );
  }
  if (message.mentionSummaryData) {
    return (
      <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
        <div className="text-xs text-muted-foreground mb-0.5">
          Mention summary · last {message.mentionSummaryData.days} days
        </div>
        {message.mentionSummaryData.summary?.latest_at && (
          <div className="text-[11px] text-muted-foreground mb-0.5">last mentioned {formatDate(message.mentionSummaryData.summary.latest_at)}</div>
        )}
        <p className="text-[11px] text-muted-foreground mb-2">How often this subject was written about lately, and how the coverage felt.</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-muted/40 border border-border rounded-md p-2">
            <div className="text-xs text-muted-foreground">Total</div>
            <div className="text-2xl font-medium text-foreground">{message.mentionSummaryData.summary?.total_count ?? 0}</div>
          </div>
          <div className="bg-muted/40 border border-border rounded-md p-2">
            <div className="text-xs text-emerald-600 dark:text-emerald-400">Positive</div>
            <div className="text-2xl font-medium text-foreground">{message.mentionSummaryData.summary?.by_sentiment?.positive ?? 0}</div>
          </div>
          <div className="bg-muted/40 border border-border rounded-md p-2">
            <div className="text-xs text-muted-foreground">Neutral</div>
            <div className="text-2xl font-medium text-foreground">{message.mentionSummaryData.summary?.by_sentiment?.neutral ?? 0}</div>
          </div>
          <div className="bg-muted/40 border border-border rounded-md p-2">
            <div className="text-xs text-red-600 dark:text-red-400">Negative</div>
            <div className="text-2xl font-medium text-foreground">{message.mentionSummaryData.summary?.by_sentiment?.negative ?? 0}</div>
          </div>
          {message.mentionSummaryData.summary?.sentiment_avg != null && (
            <div className="bg-muted/40 border border-border rounded-md p-2">
              <div className="text-xs text-muted-foreground">Avg sentiment</div>
              <div className="text-2xl font-medium text-foreground">{message.mentionSummaryData.summary.sentiment_avg.toFixed(2)}</div>
            </div>
          )}
        </div>
        {(message.mentionSummaryData.summary?.top_outlets || []).length > 0 && (
          <div className="mt-3">
            <div className="text-xs text-muted-foreground mb-1">Outlets covering it most (domain · mentions)</div>
            <div className="flex flex-wrap gap-1">
              {message.mentionSummaryData.summary.top_outlets.slice(0, 6).map((o: any) => (
                <span key={o.domain} className="text-[11px] bg-muted border border-border rounded-full px-2 py-0.5">
                  {o.domain} · {o.count}
                </span>
              ))}
            </div>
          </div>
        )}
        <a
          href={`/admin/materials-data?productId=${message.mentionSummaryData.product_id}`}
          className="text-xs text-primary hover:underline mt-3 inline-block"
        >Open Mentions tab →</a>
      </div>
    );
  }
  if (message.llmVisibilityData) {
    return (
      <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
        <div className="text-xs text-muted-foreground mb-0.5">
          LLM visibility{message.llmVisibilityData.subject_label ? ` · ${message.llmVisibilityData.subject_label}` : ''}
          {message.llmVisibilityData.forced ? ' · fresh probe' : ''}
        </div>
        <p className="text-[11px] text-muted-foreground mb-2">How AI assistants (ChatGPT, Gemini, Claude and others) talk about this subject when asked — how often it comes up, and where it ranks.</p>
        {!message.llmVisibilityData.snapshot?.present ? (
          <div className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground"><NoneYet>No AI-assistant probes have run yet — once they do, you'll see how often each model mentions this and who it names alongside.</NoneYet></div>
        ) : (
          <>
            <div className={`grid ${message.llmVisibilityData.snapshot.total_probes != null ? 'grid-cols-3' : 'grid-cols-2'} gap-3`}>
              <div className="bg-muted/40 border border-border rounded-md p-2">
                <div className="text-xs text-muted-foreground">Share of voice</div>
                <div className="text-2xl font-medium text-foreground">
                  {Math.round((message.llmVisibilityData.snapshot.share_of_voice || 0) * 100)}%
                </div>
              </div>
              <div className="bg-muted/40 border border-border rounded-md p-2">
                <div className="text-xs text-muted-foreground">Average rank</div>
                <div className="text-2xl font-medium text-foreground">
                  {message.llmVisibilityData.snapshot.avg_position
                    ? `#${message.llmVisibilityData.snapshot.avg_position.toFixed(1)}`
                    : 'not ranked'}
                </div>
              </div>
              {message.llmVisibilityData.snapshot.total_probes != null && (
                <div className="bg-muted/40 border border-border rounded-md p-2">
                  <div className="text-xs text-muted-foreground">Total probes</div>
                  <div className="text-2xl font-medium text-foreground">{message.llmVisibilityData.snapshot.total_probes}</div>
                </div>
              )}
            </div>
            {message.llmVisibilityData.snapshot.per_model && (
              <div className="mt-3 space-y-1 text-xs">
                <div className="text-[11px] text-muted-foreground">Per model — times it was mentioned out of probes run:</div>
                {Object.entries(message.llmVisibilityData.snapshot.per_model).map(([model, stats]: any) => (
                  <details key={model} className="group rounded-lg border border-border bg-muted/40">
                    <summary className="cursor-pointer list-none px-2.5 py-2 text-sm flex items-center justify-between gap-2">
                      <span className="font-medium">{model}</span>
                      <span className="text-xs text-muted-foreground">{stats.mentioned}/{stats.probes} mentions</span>
                    </summary>
                    <div className="px-2.5 pb-2.5 pt-0.5 space-y-2 text-xs">
                      {Array.isArray(stats.positions) && stats.positions.length > 0 ? (
                        <div className="text-muted-foreground">Ranks: {stats.positions.join(', ')}</div>
                      ) : (
                        <div className="text-muted-foreground"><NoneYet>No ranked positions recorded.</NoneYet></div>
                      )}
                      {Array.isArray(stats.samples) && stats.samples.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] text-muted-foreground">What {model} actually said:</div>
                          {stats.samples.map((s: any, si: number) => (
                            <div key={si} className="rounded-md border border-border bg-background/60 p-2">
                              <div className="flex items-center gap-2 mb-1">
                                {s.template && <span className="text-[10px] text-muted-foreground">{s.template}</span>}
                                {s.mentioned
                                  ? <span className="text-[10px] text-emerald-600 dark:text-emerald-400">mentioned{s.position ? ` · #${s.position}` : ''}</span>
                                  : <span className="text-[10px] text-muted-foreground">not mentioned</span>}
                                {s.sentiment && <span className="text-[10px] text-muted-foreground">· {s.sentiment}</span>}
                              </div>
                              {s.response && <p className="text-muted-foreground leading-relaxed whitespace-pre-wrap">{s.response}</p>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </details>
                ))}
              </div>
            )}
            {message.llmVisibilityData.trend?.change?.avg_position != null && (
              <div className="mt-3 text-xs text-muted-foreground">
                {/* A smaller rank number is better, so a negative delta is good news. */}
                Over {message.llmVisibilityData.trend.days} days ·{' '}
                {message.llmVisibilityData.trend.change.avg_position < 0
                  ? `improved ${Math.abs(message.llmVisibilityData.trend.change.avg_position).toFixed(1)} ranks`
                  : `slipped ${message.llmVisibilityData.trend.change.avg_position.toFixed(1)} ranks`}
                {' · '}
                {(message.llmVisibilityData.trend.change.share_of_voice >= 0 ? '+' : '')}
                {Math.round(message.llmVisibilityData.trend.change.share_of_voice * 100)} pts share of voice
                {' · '}{message.llmVisibilityData.trend.change.runs_compared} runs
              </div>
            )}
            {message.llmVisibilityData.snapshot.sentiment?.score != null && (
              <div className="mt-2 text-xs text-muted-foreground">
                How they talk about it: <strong className="text-foreground">
                  {message.llmVisibilityData.snapshot.sentiment.score > 0 ? '+' : ''}
                  {message.llmVisibilityData.snapshot.sentiment.score.toFixed(2)}
                </strong>{' '}
                ({message.llmVisibilityData.snapshot.sentiment.positive} positive ·{' '}
                {message.llmVisibilityData.snapshot.sentiment.neutral} neutral ·{' '}
                {message.llmVisibilityData.snapshot.sentiment.negative} negative, over the answers
                that actually named it)
              </div>
            )}
            {!!message.llmVisibilityData.snapshot.citations?.probes_with_citations && (
              <div className="mt-2 text-xs text-muted-foreground">
                {!!message.llmVisibilityData.snapshot.citations.ghost_citations && (
                  <div className="text-foreground">
                    {countOf(message.llmVisibilityData.snapshot.citations.ghost_citations, 'answer')} cited
                    one of your pages as a source <em>without naming you</em>.
                  </div>
                )}
                {!!message.llmVisibilityData.snapshot.citations.undecidable_no_homepage_domain && (
                  // Undecidable is not zero, and saying "zero" here would be a lie the
                  // operator has no way to check.
                  <div>
                    Citations can't be matched to you until this subject has a homepage domain set.
                  </div>
                )}
                {message.llmVisibilityData.snapshot.citations.top_cited_domains?.length > 0 && (
                  <div className="mt-1">
                    Sources the answers cited:{' '}
                    {message.llmVisibilityData.snapshot.citations.top_cited_domains
                      .slice(0, 5).map(([d, c]: any) => `${d} (${c})`).join(', ')}
                  </div>
                )}
              </div>
            )}
            {message.llmVisibilityData.snapshot.top_competitors && message.llmVisibilityData.snapshot.top_competitors.length > 0 && (
              <div className="mt-3">
                <div className="text-xs text-muted-foreground mb-1">Named alongside it most often (rivals the models bring up)</div>
                <div className="flex flex-wrap gap-1">
                  {message.llmVisibilityData.snapshot.top_competitors.slice(0, 8).map(([name, count]: any) => (
                    <span key={String(name)} className="text-[11px] bg-muted border border-border rounded-full px-2 py-0.5">
                      {String(name)} · {count}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    );
  }
  if (message.mentionFeedData) {
    return (
      <div className="bg-card text-card-foreground rounded-lg p-4 border border-border">
        <div className="text-xs text-muted-foreground mb-0.5">
          Mention feed{message.mentionFeedData.sentiment_filter ? ` · ${message.mentionFeedData.sentiment_filter}` : ''} · last {message.mentionFeedData.days} days
        </div>
        <p className="text-[11px] text-muted-foreground mb-2">The individual articles and posts that mention this subject — newest first. Open one to read the source.</p>
        {message.mentionFeedData.rows.length === 0 ? (
          <div className="rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">Nothing matches this filter yet{message.mentionFeedData.sentiment_filter ? ` for ${message.mentionFeedData.sentiment_filter} coverage` : ''} — try widening the time range or clearing the sentiment filter.</div>
        ) : (
          <ul className="divide-y divide-border">
            {message.mentionFeedData.rows.slice(0, 10).map((r) => (
              <li key={r.id} className="py-2">
                <details className="group">
                  <summary className="cursor-pointer list-none">
                    <a
                      href={safeHref(r.url)} target="_blank" rel="noopener noreferrer"
                      className="text-sm text-primary hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >{r.title || r.url}</a>
                    <div className="text-xs text-muted-foreground">
                      {r.outlet_name || r.outlet_domain}
                      {r.sentiment ? ` · ${r.sentiment}` : ''}
                      {r.published_at ? ` · ${formatDate(r.published_at)}` : ''}
                    </div>
                  </summary>
                  <div className="pt-1 space-y-1 text-xs">
                    {r.is_anomaly && (
                      <span className="inline-block text-amber-600 dark:text-amber-400 bg-muted border border-border rounded-full px-2 py-0.5">anomaly</span>
                    )}
                    {r.excerpt && <p className="text-muted-foreground">{r.excerpt}</p>}
                    {(r.author || r.outlet_type || r.sentiment_score != null) && (
                      <div className="flex items-center gap-2 flex-wrap text-muted-foreground">
                        {r.author && <span>By {r.author}</span>}
                        {r.outlet_type && <span className="bg-muted border border-border rounded-full px-2 py-0.5">{r.outlet_type}</span>}
                        {r.sentiment_score != null && <span>score {r.sentiment_score}</span>}
                      </div>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  if (message.seoResearchData) return <SEOResearchCard data={message.seoResearchData} />;
  if (message.seoGenericData) return <SEOGenericCard data={message.seoGenericData} />;
  if (message.catalogExtractionData) {
    return (
      <CatalogExtractionCandidatesCard
        catalogId={message.catalogExtractionData.catalog_id}
        query={message.catalogExtractionData.query}
        candidates={message.catalogExtractionData.candidates}
      />
    );
  }
  if (message.catalogImageCandidatesData) {
    return (
      <CatalogImageCandidatesCard
        catalogId={message.catalogImageCandidatesData.catalog_id}
        sectionId={message.catalogImageCandidatesData.section_id}
        materialId={message.catalogImageCandidatesData.material_id}
        materialName={message.catalogImageCandidatesData.material_name}
        candidates={message.catalogImageCandidatesData.candidates}
      />
    );
  }
  return null;
};
