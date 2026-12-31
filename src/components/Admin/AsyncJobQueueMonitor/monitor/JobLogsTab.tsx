import React from 'react';
import { Badge } from '@/components/core/ui/badge';
import { TabsContent } from '@/components/core/ui/tabs';
import {
  CheckCircle, FileText, Image as ImageIcon, Terminal, Rocket, Link2, Search, Flame, Ruler, PenLine,
  Brain, Palette, Factory, BarChart3, ClipboardList,
} from 'lucide-react';
import type { JobMonitor } from '@/components/Admin/AsyncJobQueueMonitor/monitor/useJobMonitor';
import { NoneYet } from '@/components/core/hub/NoneYet';

/** Every recorded event. */
export const JobLogsTab: React.FC<{ h: JobMonitor }> = ({ h }) => {
  const {
    jobCheckpoints,
  } = h;
  return (
    <TabsContent value="logs" className="space-y-4 mt-6">
      <div className="flex items-center justify-between px-1">
        <div>
          <h3 className="text-lg font-semibold text-foreground">Checkpoint Stream</h3>
          <p className="text-sm text-muted-foreground">Complete processing history with AI models, metrics, and system events</p>
        </div>
        <Badge variant="outline" className="text-xs">
          {jobCheckpoints.length} checkpoints
        </Badge>
      </div>

      <div className="border border-hairline rounded-sm overflow-hidden bg-surface-sunken">
        <div className="divide-y divide-hairline max-h-[600px] overflow-y-auto">
          {jobCheckpoints.length > 0 ? (
            [...jobCheckpoints].reverse().map((cp, idx) => {
              // Get stage-specific icon and color
              const getStageStyle = (stage: string) => {
                // Warmup stages
                if (stage.includes('warmup')) return { bg: 'bg-[hsl(var(--warning-bg))]', border: 'border-[hsl(var(--warning)/0.25)]', text: 'text-[hsl(var(--warning))]', icon: Flame };
                // Initialization
                if (stage === 'initialized') return { bg: 'bg-[hsl(var(--info-bg))]', border: 'border-[hsl(var(--info)/0.25)]', text: 'text-[hsl(var(--info))]', icon: Rocket };
                // Discovery
                if (stage === 'products_detected') return { bg: 'bg-[hsl(var(--info-bg))]', border: 'border-[hsl(var(--info)/0.25)]', text: 'text-[hsl(var(--info))]', icon: Search };
                // Stage 1.5 - Doc-level layout precompute
                if (stage === 'stage_1_5_layout_precompute') return { bg: 'bg-[hsl(var(--info-bg))]', border: 'border-[hsl(var(--info)/0.25)]', text: 'text-[hsl(var(--info))]', icon: Ruler };
                // Stage 1 - PDF Extraction
                if (stage === 'pdf_extracted' || stage === 'pdf_pages_numbered') return { bg: 'bg-[hsl(var(--info-bg))]', border: 'border-[hsl(var(--info)/0.25)]', text: 'text-[hsl(var(--info))]', icon: FileText };
                // Stage 2 - Chunking & Text Embeddings
                if (stage === 'chunks_created') return { bg: 'bg-[hsl(var(--info-bg))]', border: 'border-[hsl(var(--info)/0.25)]', text: 'text-[hsl(var(--info))]', icon: PenLine };
                if (stage === 'text_embeddings_generated') return { bg: 'bg-[hsl(var(--info-bg))]', border: 'border-[hsl(var(--info)/0.25)]', text: 'text-[hsl(var(--info))]', icon: Brain };
                // Stage 3 - Images & SLIG Embeddings
                if (stage === 'images_extracted') return { bg: 'bg-[hsl(var(--info-bg))]', border: 'border-[hsl(var(--info)/0.25)]', text: 'text-[hsl(var(--info))]', icon: ImageIcon };
                if (stage === 'image_embeddings_generated') return { bg: 'bg-[hsl(var(--info-bg))]', border: 'border-[hsl(var(--info)/0.25)]', text: 'text-[hsl(var(--info))]', icon: Palette };
                // Stage 4 - Product Creation
                if (stage === 'products_created') return { bg: 'bg-[hsl(var(--success-bg))]', border: 'border-[hsl(var(--success)/0.25)]', text: 'text-[hsl(var(--success))]', icon: Factory };
                // Stage 5 - Relationships
                if (stage === 'relationships_created') return { bg: 'bg-[hsl(var(--warning-bg))]', border: 'border-[hsl(var(--warning)/0.25)]', text: 'text-[hsl(var(--warning))]', icon: Link2 };
                // Other metadata stages
                if (stage === 'metadata_extracted' || stage === 'document_entities_created') return { bg: 'bg-[hsl(var(--success-bg))]', border: 'border-[hsl(var(--success)/0.25)]', text: 'text-[hsl(var(--success))]', icon: BarChart3 };
                // Completion
                if (stage === 'completed') return { bg: 'bg-[hsl(var(--success-bg))]', border: 'border-[hsl(var(--success)/0.25)]', text: 'text-[hsl(var(--success))]', icon: CheckCircle };
                return { bg: 'bg-surface-sunken', border: 'border-hairline', text: 'text-foreground', icon: ClipboardList };
              };
              const style = getStageStyle(cp.stage);

              // Format checkpoint-specific details
              const getCheckpointDetails = () => {
                const data = cp.checkpoint_data || {};
                const meta = cp.metadata || {};

                switch(cp.stage) {
                  case 'warmup_started':
                    return {
                      title: 'Endpoint Warm-up Started',
                      details: [
                        { label: 'Endpoints', value: data.endpoints_to_warmup?.join(', ') || 'N/A' },
                        { label: 'Total', value: data.total_endpoints },
                      ],
                    };
                  case 'warmup_complete':
                    return {
                      title: 'AI Model Endpoints Ready',
                      details: [
                        { label: 'Ready', value: `${data.total_ready} endpoints` },
                        { label: 'Models', value: data.endpoint_names?.join(', ') || 'N/A' },
                        { label: 'Failed', value: meta.warmup_summary?.failed_count || 0 },
                      ],
                    };
                  case 'initialized':
                    return {
                      title: 'Document Processing Initialized',
                      details: [
                        { label: 'File', value: data.filename },
                        { label: 'Size', value: data.file_size ? `${(data.file_size / 1024 / 1024).toFixed(2)} MB` : 'N/A' },
                        { label: 'Discovery Model', value: meta.discovery_model || 'claude-vision' },
                      ],
                    };
                  case 'products_detected':
                    return {
                      title: 'Product Discovery Complete',
                      details: [
                        { label: 'Products', value: data.products_detected },
                        { label: 'Product Names', value: data.product_names?.join(', ') || 'N/A' },
                        { label: 'Pages', value: data.total_pages },
                        { label: 'Confidence', value: meta.confidence_score ? `${(meta.confidence_score * 100).toFixed(0)}%` : 'N/A' },
                        { label: 'Model', value: meta.discovery_model || 'claude-vision' },
                        { label: 'Processing Time', value: meta.processing_time_ms ? `${(meta.processing_time_ms / 1000).toFixed(1)}s` : 'N/A' },
                      ],
                    };
                  // Stage 1.5: doc-level layout precompute (PaddleOCR structural-pass cache)
                  case 'stage_1_5_layout_precompute': {
                    const paths = (data.extraction_paths || {}) as Record<string, number>;
                    const pathsLine = Object.entries(paths)
                      .filter(([, n]) => Number(n) > 0)
                      .map(([k, n]) => `${k}=${n}`)
                      .join(', ') || 'N/A';
                    const status = (cp as any).status || 'completed';
                    const skipped = data.skipped_reason as string | undefined;
                    return {
                      title:
                        status === 'failed'
                          ? 'Layout Precompute Failed'
                          : status === 'in_progress'
                            ? 'Layout Precompute Running'
                            : skipped
                              ? `Layout Precompute Skipped (${skipped})`
                              : 'Layout Precompute Complete',
                      details: [
                        { label: 'Status', value: status },
                        { label: 'Total Physical Pages', value: data.pages_total },
                        { label: 'Already Cached', value: data.pages_cached_already },
                        { label: 'Pages Processed', value: data.pages_processed },
                        { label: 'Pages Persisted', value: data.pages_persisted },
                        { label: 'Extraction Paths', value: pathsLine },
                        { label: 'Duration', value: data.duration_ms ? `${(Number(data.duration_ms) / 1000).toFixed(1)}s` : 'N/A' },
                        ...(data.error ? [{ label: 'Error', value: String(data.error) }] : []),
                      ],
                    };
                  }
                  case 'completed':
                    return {
                      title: 'Processing Pipeline Complete',
                      details: [
                        { label: 'Products Created', value: data.products_created },
                        { label: 'Chunks Created', value: data.chunks_created },
                        { label: 'Images Processed', value: data.images_processed },
                        { label: 'Total Time', value: meta.processing_time ? `${meta.processing_time.toFixed(1)}s` : 'N/A' },
                        { label: 'Pages Processed', value: meta.pages_processed },
                      ],
                    };
                  // Stage 1: PDF Extraction
                  case 'pdf_extracted':
                    return {
                      title: `PDF Pages Extracted - ${data.product_name || 'Product'}`,
                      details: [
                        { label: 'Product', value: data.product_name || 'N/A' },
                        { label: 'Product #', value: data.product_index },
                        { label: 'Pages', value: data.pages_extracted },
                        { label: 'Physical Pages', value: data.physical_pages?.join(', ') || 'N/A' },
                        { label: 'Layout Regions', value: meta.layout_regions_detected || 0 },
                        { label: 'Spread Layout', value: meta.has_spread_layout ? 'Yes' : 'No' },
                      ],
                    };
                  case 'pdf_pages_numbered':
                    return {
                      title: 'PDF Pages Numbered',
                      details: [
                        { label: 'Total Pages', value: data.total_pages },
                        { label: 'Pages Numbered', value: data.pages_numbered || data.total_pages },
                      ],
                    };
                  // Stage 2: Chunking & Embeddings
                  case 'chunks_created':
                    return {
                      title: `Text Chunks Created - ${data.product_name || 'Product'}`,
                      details: [
                        { label: 'Product', value: data.product_name || 'N/A' },
                        { label: 'Product #', value: data.product_index },
                        { label: 'Chunks', value: data.chunks_created },
                        { label: 'Text Embeddings', value: meta.text_embeddings_generated || 0 },
                        { label: 'Layout-Aware', value: meta.layout_aware ? 'Yes' : 'No' },
                      ],
                    };
                  case 'text_embeddings_generated':
                    return {
                      title: `Text Embeddings Generated - ${data.product_name || 'Product'}`,
                      details: [
                        { label: 'Product', value: data.product_name || 'N/A' },
                        { label: 'Product #', value: data.product_index },
                        { label: 'Embeddings', value: data.text_embeddings_generated },
                        { label: 'Chunks', value: meta.chunks_created || 0 },
                      ],
                    };
                  // Stage 3: Images & SLIG
                  case 'images_extracted':
                    return {
                      title: `Images Extracted - ${data.product_name || 'Product'}`,
                      details: [
                        { label: 'Product', value: data.product_name || 'N/A' },
                        { label: 'Product #', value: data.product_index },
                        { label: 'Images', value: data.images_processed },
                        { label: 'Material', value: meta.images_material || 0 },
                        { label: 'Non-Material', value: meta.images_non_material || 0 },
                      ],
                    };
                  case 'image_embeddings_generated':
                    return {
                      title: `SLIG Embeddings Generated - ${data.product_name || 'Product'}`,
                      details: [
                        { label: 'Product', value: data.product_name || 'N/A' },
                        { label: 'Product #', value: data.product_index },
                        { label: 'SLIG Embeddings', value: data.clip_embeddings_generated },
                        { label: 'Images', value: meta.images_processed || 0 },
                      ],
                    };
                  // Stage 4: Product Creation
                  case 'products_created':
                    return {
                      title: `Product Created in DB - ${data.product_name || 'Product'}`,
                      details: [
                        { label: 'Product', value: data.product_name || 'N/A' },
                        { label: 'Product #', value: data.product_index },
                        { label: 'DB ID', value: data.product_db_id?.slice(0, 8) || 'N/A' },
                        { label: 'Layout Regions', value: meta.layout_regions_stored || 0 },
                        { label: 'Tables', value: meta.tables_extracted || 0 },
                      ],
                    };
                  // Stage 5: Relationships
                  case 'relationships_created':
                    return {
                      title: `Entity Links Created - ${data.product_name || 'Product'}`,
                      details: [
                        { label: 'Product', value: data.product_name || 'N/A' },
                        { label: 'Product #', value: data.product_index },
                        { label: 'Relationships', value: data.relationships_created },
                        { label: 'Chunks Linked', value: meta.chunks_linked || 0 },
                        { label: 'Images Linked', value: meta.images_linked || 0 },
                      ],
                    };
                  // Other stages
                  case 'metadata_extracted':
                    return {
                      title: 'Metadata Extracted',
                      details: [
                        { label: 'Fields', value: Object.keys(data).length },
                        ...Object.entries(data).slice(0, 4).map(([k, v]) => ({
                          label: k.replace(/_/g, ' '),
                          value: typeof v === 'object' ? JSON.stringify(v).slice(0, 30) : String(v),
                        })),
                      ],
                    };
                  case 'document_entities_created':
                    return {
                      title: 'Document Entities Created',
                      details: [
                        { label: 'Entities', value: data.entities_created || 0 },
                        { label: 'Types', value: data.entity_types?.join(', ') || 'N/A' },
                      ],
                    };
                  default:
                    return {
                      title: cp.stage.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
                      details: Object.entries(data).slice(0, 5).map(([k, v]) => ({
                        label: k.replace(/_/g, ' '),
                        value: typeof v === 'object' ? JSON.stringify(v).slice(0, 50) : String(v),
                      })),
                    };
                }
              };

              const details = getCheckpointDetails();

              return (
                <div key={cp.id || idx} className={`px-4 py-4 hover:bg-surface-sunken transition-colors ${style.bg}`}>
                  <div className="flex items-start gap-4">
                    {/* Timestamp and Icon */}
                    <div className="flex flex-col items-center gap-1">
                      <style.icon className={`h-5 w-5 ${style.text}`} aria-hidden="true" />
                      <span className="text-xs font-mono text-muted-foreground">
                        {new Date(cp.created_at).toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </span>
                    </div>

                    {/* Main Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-2">
                        <Badge variant="outline" className={`text-xs ${style.bg} ${style.text} ${style.border} font-bold py-0.5`}>
                          {cp.stage.replace(/_/g, ' ')}
                        </Badge>
                        <span className="text-xs font-medium text-foreground">{details.title}</span>
                      </div>

                      {/* Details Grid */}
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-1">
                        {details.details.filter(d => d.value !== undefined && d.value !== null && d.value !== 'N/A').map((detail, i) => (
                          <div key={i} className="text-xs">
                            <span className="text-muted-foreground">{detail.label}:</span>
                            <span className="ml-1 text-foreground font-medium">
                              {String(detail.value).length > 60
                                ? String(detail.value).slice(0, 60) + '...'
                                : String(detail.value)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Status Badge */}
                    <Badge variant="success" className="text-xs h-5 shrink-0">
                      OK
                    </Badge>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="p-12 text-center text-muted-foreground">
              <Terminal className="h-8 w-8 mx-auto mb-2 opacity-20" />
              <p className="text-sm"><NoneYet>No technical logs available for this job yet.</NoneYet></p>
            </div>
          )}
        </div>
      </div>
    </TabsContent>
  );
};
