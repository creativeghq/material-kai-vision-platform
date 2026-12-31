import React from 'react';
import { formatTime as formatTimeOfDay } from '@/utils/datetime';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { Badge } from '@/components/core/ui/badge';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import {
  RefreshCw, AlertCircle, CheckCircle, Clock, Zap, Activity, ChevronRight, Package, XCircle,
  ExternalLink,
} from 'lucide-react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/core/ui/accordion';
import { PRODUCT_STAGES } from '@/components/Admin/AsyncJobQueueMonitor/constants';
import { DataFields } from '@/components/shared/DataFields';
import { statusTone } from '@/utils/statusTone';
import type { JobMonitor } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitor';
import { NoneYet } from '@/components/core/hub/NoneYet';

/** The products of this import and how far each one is. */
export const JobProductList: React.FC<{ h: JobMonitor }> = ({ h }) => {
  const {
    navigate, productProgress, productPage, setProductPage, loadingProducts, productCosts,
  } = h;
  return (
    <Card>
      <CardHeader className="pb-3 border-b bg-surface-sunken">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Package className="h-4 w-4 text-primary" />
            Product Processing Pipeline
          </CardTitle>
          <div className="text-xs text-muted-foreground font-medium">
            {productProgress.filter(p => p.status === 'completed').length} / {productProgress.length} Completed
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {productProgress.length > 0 ? (
          <>
          <Accordion type="multiple" className="w-full">
            {paginate(productProgress, clampPage(productPage, productProgress.length)).map((product, productIndex) => {
              const isCompleted = product.status === 'completed';
              const isFailed = product.status === 'failed';
              const isProcessing = product.status === 'processing';

              return (
                <AccordionItem key={product.id} value={product.id} className="border-b px-4">
                  <AccordionTrigger className="hover:no-underline py-4">
                    <div className="flex items-center gap-3 flex-1">
                      {/* Status Icon */}
                      {isFailed ? (
                        <div className="w-8 h-8 rounded-full bg-[hsl(var(--error-bg))] flex items-center justify-center">
                          <XCircle className="h-5 w-5 text-[hsl(var(--error))]" />
                        </div>
                      ) : isProcessing ? (
                        <div className="w-8 h-8 rounded-full bg-[hsl(var(--info-bg))] flex items-center justify-center">
                          <RefreshCw className="h-5 w-5 text-[hsl(var(--info))] animate-spin" />
                        </div>
                      ) : isCompleted ? (
                        <div className="w-8 h-8 rounded-full bg-[hsl(var(--success-bg))] flex items-center justify-center">
                          <CheckCircle className="h-5 w-5 text-[hsl(var(--success))]" />
                        </div>
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-hairline flex items-center justify-center">
                          <Clock className="h-5 w-5 text-muted-foreground" />
                        </div>
                      )}

                      {/* Product Info */}
                      <div className="flex-1 text-left">
                        <div className="font-semibold text-foreground leading-tight flex items-center gap-2">
                          <span>#{productIndex + 1}</span>
                          <span>{product.product_name}</span>
                        </div>
                        <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2">
                          {product.product_id ? (
                            <span className="bg-hairline px-1.5 py-0.5 rounded text-muted-foreground">
                              ID: {product.product_id.slice(0, 8)}
                            </span>
                          ) : (
                            <span className="bg-[hsl(var(--warning-bg))] px-1.5 py-0.5 rounded text-[hsl(var(--warning))]">
                              Awaiting Creation
                            </span>
                          )}
                          {product.current_stage && (
                            <span className="flex items-center gap-1 text-primary">
                              <Activity className="h-3 w-3" />
                              {product.current_stage}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Per-product AI cost (summed from ai_usage_logs).
                          Shown inline in the trigger so the expensive
                          products bubble up visually without expanding. */}
                      {product.product_id && productCosts[product.product_id] !== undefined && productCosts[product.product_id] > 0 && (
                        <Badge variant="warning" className="ml-auto shadow-none" title="Total AI cost for this product (sum of billed_cost_usd from ai_usage_logs)">
                          ${productCosts[product.product_id].toFixed(4)}
                        </Badge>
                      )}

                      {/* Status word */}
                      <span
                        className={`${product.product_id && productCosts[product.product_id] ? 'ml-2' : 'ml-auto'} text-xs ${statusTone(product.status)}`}
                      >
                        {product.status.toUpperCase()}
                      </span>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="pb-6 pt-2">
                    <div className="space-y-4 pl-11">
                      {/* Error Message */}
                      {product.error_message && (
                        <div className="bg-[hsl(var(--error-bg))] border border-[hsl(var(--error)/0.25)] rounded-md p-3 flex gap-3">
                          <AlertCircle className="h-5 w-5 text-[hsl(var(--error))] shrink-0 mt-0.5" />
                          <div>
                            <h5 className="text-xs font-semibold text-[hsl(var(--error))]">Processing Error</h5>
                            <p className="text-xs text-[hsl(var(--error))] mt-0.5">{product.error_message}</p>
                          </div>
                        </div>
                      )}

                      {/* Timing Information */}
                      {(product.started_at || product.completed_at) && (
                        <div className="bg-surface-sunken border border-hairline rounded-md p-3">
                          <div className="grid grid-cols-2 gap-3 text-xs">
                            {product.started_at && (
                              <div>
                                <span className="text-muted-foreground font-medium">Started:</span>
                                <span className="ml-2 text-foreground">
                                  {formatTimeOfDay(product.started_at)}
                                </span>
                              </div>
                            )}
                            {product.completed_at && (
                              <div>
                                <span className="text-muted-foreground font-medium">Completed:</span>
                                <span className="ml-2 text-foreground">
                                  {formatTimeOfDay(product.completed_at)}
                                </span>
                              </div>
                            )}
                            {product.started_at && product.completed_at && (
                              <div className="col-span-2">
                                <span className="text-muted-foreground font-medium">Processing Time:</span>
                                <span className="ml-2 text-foreground font-semibold">
                                  {(() => {
                                    const start = new Date(product.started_at).getTime();
                                    const end = new Date(product.completed_at).getTime();
                                    const durationMs = end - start;
                                    const seconds = Math.floor(durationMs / 1000);
                                    const minutes = Math.floor(seconds / 60);
                                    const remainingSeconds = seconds % 60;
                                    return minutes > 0
                                      ? `${minutes}m ${remainingSeconds}s`
                                      : `${seconds}s`;
                                  })()}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Product Pipeline Stages */}
                      <div className="space-y-3">
                        <h5 className="text-xs font-semibold text-foreground">Processing Pipeline</h5>

                        {/* Stage Flow with Details */}
                        <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
                          {PRODUCT_STAGES.map((stage) => {
                            const isStageCompleted = product.stages_completed?.includes(stage.id);
                            const isCurrentStage = product.current_stage === stage.id;
                            const StageIcon = stage.icon;

                            // Get stage-specific metrics from product.metrics
                            const getStageMetric = () => {
                              const metrics = product.metrics || {};
                              switch(stage.id) {
                                case 'extraction':
                                  return metrics.pages_extracted ? `${metrics.pages_extracted} pages` : null;
                                case 'chunking':
                                  return metrics.chunks_created ? `${metrics.chunks_created} chunks` : null;
                                case 'images':
                                  return metrics.images_processed ? `${metrics.images_processed} images` : null;
                                case 'creation':
                                  return metrics.product_db_id ? 'Created' : null;
                                case 'relationships':
                                  return metrics.relationships_created ? `${metrics.relationships_created} links` : null;
                                default:
                                  return null;
                              }
                            };

                            const stageMetric = getStageMetric();

                            return (
                              <div
                                key={stage.id}
                                className={`flex flex-col items-center text-center p-3 rounded-lg border transition-all duration-200 ${
                                  isStageCompleted ? 'bg-[hsl(var(--success-bg))] border-[hsl(var(--success)/0.25)] text-[hsl(var(--success))]' :
                                  isCurrentStage ? 'bg-[hsl(var(--info-bg))] border-[hsl(var(--info)/0.25)] text-[hsl(var(--info))] ring-2 ring-[hsl(var(--info)/0.4)]' :
                                  'bg-surface-sunken border-hairline text-muted-foreground'
                                }`}
                              >
                                <div className={`w-8 h-8 rounded-full flex items-center justify-center mb-2 ${
                                  isStageCompleted ? 'bg-[hsl(var(--success-bg))]' :
                                  isCurrentStage ? 'bg-[hsl(var(--info-bg))] animate-pulse' :
                                  'bg-hairline'
                                }`}>
                                  {isCurrentStage ? (
                                    <RefreshCw className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <StageIcon className="h-4 w-4" />
                                  )}
                                </div>
                                <span className="text-xs font-bold leading-tight">{stage.name}</span>
                                {stageMetric && isStageCompleted && (
                                  <span className="text-xs font-semibold text-[hsl(var(--success))] mt-1">{stageMetric}</span>
                                )}
                                {!stageMetric && (
                                  <span className="text-xs text-muted-foreground mt-1 leading-tight">{stage.description}</span>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* Detailed Metrics - Show metrics from product.metrics */}
                        {product.metrics && Object.keys(product.metrics).length > 0 && (
                          <div className="mt-4 grid grid-cols-2 md:grid-cols-5 gap-3">
                            {/* Chunks Created */}
                            {product.metrics.chunks_created !== undefined && (
                              <div className="border-t border-hairline pt-3">
                                <div className="text-xs text-muted-foreground mb-1">Text Chunks</div>
                                <div className="text-lg font-bold text-foreground">{product.metrics.chunks_created}</div>
                                <div className="text-xs text-muted-foreground mt-0.5">Semantic segments</div>
                              </div>
                            )}

                            {/* Images Processed */}
                            {product.metrics.images_processed !== undefined && (
                              <div className="border-t border-hairline pt-3">
                                <div className="text-xs text-muted-foreground mb-1">Images</div>
                                <div className="text-lg font-bold text-foreground">{product.metrics.images_processed}</div>
                                <div className="text-xs text-muted-foreground mt-0.5">Vision classified</div>
                              </div>
                            )}

                            {/* Relationships Created */}
                            {product.metrics.relationships_created !== undefined && (
                              <div className="border-t border-hairline pt-3">
                                <div className="text-xs text-muted-foreground mb-1">Relations</div>
                                <div className="text-lg font-bold text-foreground">{product.metrics.relationships_created}</div>
                                <div className="text-xs text-muted-foreground mt-0.5">Entity links</div>
                              </div>
                            )}

                            {/* Processing Time */}
                            {product.metrics.processing_time_ms !== undefined && (
                              <div className="border-t border-hairline pt-3">
                                <div className="text-xs text-muted-foreground mb-1">Time</div>
                                <div className="text-lg font-bold text-foreground">
                                  {(() => {
                                    const ms = product.metrics.processing_time_ms;
                                    const seconds = Math.floor(ms / 1000);
                                    const minutes = Math.floor(seconds / 60);
                                    return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
                                  })()}
                                </div>
                                <div className="text-xs text-muted-foreground mt-0.5">Processing</div>
                              </div>
                            )}

                            {/* AI Cost (summed from ai_usage_logs.billed_cost_usd) */}
                            {product.product_id && productCosts[product.product_id] !== undefined && (
                              <div className="border-t border-hairline pt-3">
                                <div className="text-xs text-muted-foreground mb-1">AI Cost</div>
                                <div className="text-lg font-bold text-[hsl(var(--warning))]">
                                  ${productCosts[product.product_id].toFixed(4)}
                                </div>
                                <div className="text-xs text-muted-foreground mt-0.5">
                                  Sum of billed_cost_usd
                                </div>
                              </div>
                            )}

                            {/* Product DB Link */}
                            {product.metrics.product_db_id && (
                              <div className="border-t border-hairline pt-3">
                                <div className="text-xs text-muted-foreground mb-1">Product</div>
                                <button
                                  onClick={() => {
                                    navigate(`/admin/materials-data?productId=${product.metrics.product_db_id}`);
                                  }}
                                  className="text-sm font-bold text-primary hover:underline flex items-center gap-1"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  View Product
                                </button>
                                <div className="text-xs text-muted-foreground mt-0.5">
                                  ID: {product.metrics.product_db_id.slice(0, 8)}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* AI Models Used */}
                        {product.metadata?.models_used && (
                          <div className="mt-4 bg-surface-sunken border border-hairline rounded-sm p-3">
                            <h6 className="text-xs font-semibold text-foreground mb-2 flex items-center gap-1">
                              <Zap className="h-3 w-3" />
                              AI Models Used
                            </h6>
                            <div className="flex flex-wrap gap-2">
                              {Object.entries(product.metadata.models_used).map(([model, usage]) => (
                                <Badge variant="info" key={model} className="text-xs">
                                  {model}: {String(usage)}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Technical Details */}
                        {product.metadata && Object.keys(product.metadata).length > 0 && (
                          <details className="mt-4 group">
                            <summary className="cursor-pointer text-xs font-semibold text-muted-foreground hover:text-primary transition-colors flex items-center gap-1">
                              <ChevronRight className="h-3 w-3 group-open:rotate-90 transition-transform" />
                              Technical Metadata
                            </summary>
                            <div className="mt-2 rounded-sm border border-hairline bg-surface-sunken p-3 text-xs">
                              <DataFields data={product.metadata} />
                            </div>
                          </details>
                        )}
                      </div>
                    </div>
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
          <TablePagination
            page={clampPage(productPage, productProgress.length)}
            total={productProgress.length}
            onPageChange={setProductPage}
            label="products"
          />
          </>
        ) : loadingProducts ? (
          <div className="p-12 text-center text-muted-foreground">
            <RefreshCw className="h-12 w-12 mx-auto mb-3 opacity-20 animate-spin" />
            <p className="text-sm font-medium">Loading products…</p>
          </div>
        ) : (
          <div className="p-12 text-center text-muted-foreground">
            <Package className="h-12 w-12 mx-auto mb-3 opacity-20" />
            <p className="text-sm font-medium"><NoneYet>No products detected yet</NoneYet></p>
            <p className="text-xs mt-1">Products will appear here once the discovery phase completes</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
};
