import React from 'react';
import { Card, CardContent } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { toast } from 'sonner';
import { Zap, Download } from 'lucide-react';
import { formatNumber } from '@/utils/decimal';
import type { JobMonitor } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitor';

/** Technical details and AI spend. */
export const JobFacts: React.FC<{ h: JobMonitor }> = ({ h }) => {
  const {
    selectedJob, jobCheckpoints, productProgress, jobAiSpend, jobAiSpendError,
  } = h;
  return (
    <div className="mt-8 pt-6 border-t border-hairline space-y-4">
      <div className="flex items-center justify-between px-1">
        <h4 className="text-xs font-bold text-muted-foreground">Processing Success Metrics</h4>
        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              const failedProducts = productProgress.filter(p => p.status === 'failed');
              const failureReport = {
                has_failures: !!(selectedJob?.error || failedProducts.length > 0),
                job_error: selectedJob?.error || null,
                failed_stage: selectedJob?.metadata?.stage || null,
                failed_at: selectedJob?.failed_at || null,
                product_failures: failedProducts.map(p => ({
                  product_name: p.product_name,
                  product_id: p.product_id,
                  error: p.error_message,
                  error_stage: p.error_stage,
                  failed_at: p.updated_at,
                })),
              };

              const data = {
                export_info: {
                  generated_at: new Date().toISOString(),
                  job_id: selectedJob?.id,
                  status: selectedJob?.status,
                  filename: selectedJob?.metadata?.filename,
                },
                failure_diagnostics: failureReport,
                job_metadata: selectedJob?.metadata,
                products: productProgress,
                checkpoint_history: jobCheckpoints.map(cp => ({
                  timestamp: cp.created_at,
                  stage: cp.stage,
                  details: cp.checkpoint_data?.message || cp.checkpoint_data?.status || 'Operation successful',
                  metadata: cp.metadata,
                })),
                raw_job_data: selectedJob,
              };
              navigator.clipboard.writeText(JSON.stringify(data, null, 2));
              toast.success('Enhanced Diagnostic JSON copied to clipboard');
            }}
            className="flex items-center gap-1.5 px-2 py-1 rounded bg-hairline hover:bg-white/20 text-muted-foreground transition-colors"
          >
            <Download className="h-3 w-3" />
            <span className="text-xs font-bold">Export Result</span>
          </button>
          <div className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${
              selectedJob?.status === 'processing' || selectedJob?.status === 'retrying' ? 'bg-[hsl(var(--info))] animate-pulse' :
              selectedJob?.status === 'failed' ? 'bg-[hsl(var(--error))]' :
              selectedJob?.status === 'completed' ? 'bg-[hsl(var(--success))]' :
              selectedJob?.status === 'pending' || selectedJob?.status === 'initialized' ? 'bg-[hsl(var(--warning))] animate-pulse' :
              'bg-muted-foreground'
            }`}></span>
            <span className="text-xs font-bold text-muted-foreground">
              {selectedJob?.status === 'processing' || selectedJob?.status === 'retrying' ? 'Live — Processing' :
               selectedJob?.status === 'failed' ? 'Failed' :
               selectedJob?.status === 'completed' ? 'Completed' :
               selectedJob?.status === 'pending' ? 'Queued' :
               selectedJob?.status || 'Unknown'}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
        <Card className="bg-primary/5 border-none shadow-none">
          <CardContent className="p-4">
            <div className="text-xs font-bold text-primary mb-1">Products</div>
            <div className="text-2xl font-black text-foreground">
              {selectedJob?.metadata?.result?.products_discovered || selectedJob?.metadata?.products_discovered || productProgress.length || 0}
            </div>
            <div className="text-xs text-muted-foreground mt-1">AI Identified</div>
          </CardContent>
        </Card>

        <Card className="bg-[hsl(var(--info-bg))] border-none shadow-none">
          <CardContent className="p-4">
            <div className="text-xs font-bold text-[hsl(var(--info))] mb-1">Chunks</div>
            <div className="text-2xl font-black text-foreground">
              {selectedJob?.metadata?.chunks_created || 0}
            </div>
            <div className="text-xs text-muted-foreground mt-1">Semantic blocks</div>
          </CardContent>
        </Card>

        <Card className="bg-[hsl(var(--info-bg))] border-none shadow-none">
          <CardContent className="p-4">
            <div className="text-xs font-bold text-[hsl(var(--info))] mb-1">Knowledge</div>
            <div className="text-2xl font-black text-foreground">
              {selectedJob?.metadata?.result?.total_entities || 0}
            </div>
            <div className="text-xs text-muted-foreground mt-1">Entity Nodes</div>
          </CardContent>
        </Card>

        <Card className="bg-[hsl(var(--info-bg))] border-none shadow-none">
          <CardContent className="p-4">
            <div className="text-xs font-bold text-[hsl(var(--info))] mb-1">Relational</div>
            <div className="text-2xl font-black text-foreground">
              {selectedJob?.metadata?.result?.total_relations || 0}
            </div>
            <div className="text-xs text-muted-foreground mt-1">Graph Edges</div>
          </CardContent>
        </Card>

        <Card className="bg-[hsl(var(--warning-bg))] border-none shadow-none">
          <CardContent className="p-4">
            <div className="text-xs font-bold text-[hsl(var(--warning))] mb-1">Throughput</div>
            <div className="text-2xl font-black text-foreground">
              {(() => {
                const start = selectedJob?.started_at ? new Date(selectedJob.started_at).getTime() : 0;
                const end = selectedJob?.completed_at ? new Date(selectedJob.completed_at).getTime() : Date.now();
                const durationMin = (end - start) / 60000;
                const pages = selectedJob?.metadata?.extracted_pages || selectedJob?.metadata?.total_pages || 1;
                return durationMin > 0 ? (pages / durationMin).toFixed(1) : '0.0';
              })()}
            </div>
            <div className="text-xs text-muted-foreground mt-1">Pages / minute</div>
          </CardContent>
        </Card>

        <Card className="bg-[hsl(var(--success-bg))] border-none shadow-none">
          <CardContent className="p-4">
            <div className="text-xs font-bold text-[hsl(var(--success))] mb-1">Quality</div>
            <div className="text-2xl font-black text-foreground">
              {/* Was `: '94%'` — a literal, rendered as a measured quality score for every
                  job that never produced one. A constructed value presented as a
                  measurement is the same defect as AD-1's hard-coded green light, and on a
                  "Quality" tile it is the number an operator would act on. (#365 AD-11) */}
              {selectedJob?.metadata?.result?.confidence_score
                ? `${(selectedJob.metadata.result.confidence_score * 100).toFixed(0)}%`
                : <span className="text-muted-foreground">—</span>}
            </div>
            <div className="text-xs text-muted-foreground mt-1">
              {selectedJob?.metadata?.result?.confidence_score ? 'Model Conf.' : 'Not reported'}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* AI Model Cost & Usage Analytics — MEASURED, never estimated. (#365 AD-11) */}
      {(() => {
        const spend = jobAiSpend;

        if (jobAiSpendError) {
          return (
            <div className="mt-6 pt-6 border-t border-hairline">
              <h4 className="text-xs font-bold text-muted-foreground flex items-center gap-2 mb-2">
                <Zap className="h-4 w-4 text-[hsl(var(--warning))]" />
                AI Model Cost &amp; Usage
              </h4>
              <p className="text-sm text-destructive">
                Recorded spend could not be loaded ({jobAiSpendError}) — this job&apos;s cost is unknown, not zero.
              </p>
            </div>
          );
        }

        if (spend === null) {
          return (
            <div className="mt-6 pt-6 border-t border-hairline">
              <h4 className="text-xs font-bold text-muted-foreground flex items-center gap-2 mb-2">
                <Zap className="h-4 w-4 text-[hsl(var(--warning))]" />
                AI Model Cost &amp; Usage
              </h4>
              <p className="text-sm text-muted-foreground">Loading recorded spend…</p>
            </div>
          );
        }

        if (spend.length === 0) {
          return (
            <div className="mt-6 pt-6 border-t border-hairline">
              <h4 className="text-xs font-bold text-muted-foreground flex items-center gap-2 mb-2">
                <Zap className="h-4 w-4 text-[hsl(var(--warning))]" />
                AI Model Cost &amp; Usage
              </h4>
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">No spend recorded against this job.</span>{' '}
                The pipeline does not stamp <code>ai_usage_logs.job_id</code>, so per-job cost
                cannot be attributed today. This panel used to fill the gap with an estimate
                built from invented per-page and per-token constants — that number is gone
                rather than replaced, because a plausible figure here is worse than none.
              </p>
            </div>
          );
        }

        const totalCost = spend.reduce((sum, m) => sum + m.billed_usd, 0);
        const totalTokens = spend.reduce((sum, m) => sum + m.input_tokens + m.output_tokens, 0);
        const totalCalls = spend.reduce((sum, m) => sum + m.calls, 0);

        return (
          <div className="mt-6 pt-6 border-t border-hairline">
            <div className="flex items-center justify-between mb-4">
              <h4 className="text-xs font-bold text-muted-foreground flex items-center gap-2">
                <Zap className="h-4 w-4 text-[hsl(var(--warning))]" />
                AI Model Cost &amp; Usage <span className="normal-case font-normal">(recorded)</span>
              </h4>
              <div className="flex items-center gap-3">
                <Badge variant="success">
                  Total: ${totalCost.toFixed(4)}
                </Badge>
                <Badge variant="info">
                  {formatNumber(totalCalls)} calls
                </Badge>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
              <Card className="bg-[hsl(var(--warning-bg))] border-[hsl(var(--warning)/0.25)]">
                <CardContent className="p-3">
                  <div className="text-xs font-bold text-[hsl(var(--warning))]">Billed Cost</div>
                  <div className="text-xl font-black text-[hsl(var(--warning))]">${totalCost.toFixed(4)}</div>
                  <div className="text-xs text-[hsl(var(--warning))]">USD, from ai_usage_logs</div>
                </CardContent>
              </Card>
              <Card className="bg-[hsl(var(--info-bg))] border-[hsl(var(--info)/0.25)]">
                <CardContent className="p-3">
                  <div className="text-xs font-bold text-[hsl(var(--info))]">Total Tokens</div>
                  <div className="text-xl font-black text-[hsl(var(--info))]">{(totalTokens / 1000).toFixed(1)}K</div>
                  <div className="text-xs text-[hsl(var(--info))]">input + output</div>
                </CardContent>
              </Card>
              <Card className="bg-[hsl(var(--success-bg))] border-[hsl(var(--success)/0.25)]">
                <CardContent className="p-3">
                  <div className="text-xs font-bold text-[hsl(var(--success))]">Calls</div>
                  <div className="text-xl font-black text-[hsl(var(--success))]">{formatNumber(totalCalls)}</div>
                  <div className="text-xs text-[hsl(var(--success))]">logged operations</div>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-2">
              {spend.map((m) => (
                <div key={m.model_name} className="bg-surface-sunken rounded-lg p-3 border border-hairline">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-sm text-foreground">{m.model_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {formatNumber(m.calls)} call{m.calls === 1 ? '' : 's'}
                        {m.input_tokens + m.output_tokens > 0
                          ? ` · ${((m.input_tokens + m.output_tokens) / 1000).toFixed(1)}K tokens`
                          : ''}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-bold text-sm text-foreground">${m.billed_usd.toFixed(4)}</div>
                      {m.failed > 0 && (
                        <div className="text-xs text-destructive">{m.failed} failed</div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}
    </div>
  );
};
