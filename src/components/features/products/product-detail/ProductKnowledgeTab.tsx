import React from 'react';
import { Button } from '@/components/core/ui/button';
import { Badge } from '@/components/core/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/core/ui/card';
import { TabsContent } from '@/components/core/ui/tabs';
import { Loader2, BookOpen } from 'lucide-react';
import { ProductDocumentSearch } from '@/components/features/products/ProductDocumentSearch';
import { ProductCertificates } from '@/components/features/products/ProductCertificates';
import { ProductDocumentDownload } from '@/components/features/products/ProductDocumentDownload';
import { ProductDatasheetButton } from '@/components/features/products/ProductDatasheetButton';
import type { ProductDetail } from '@/components/features/products/product-detail/buildProductDetail';
import { NoneYet } from '@/components/core/hub/NoneYet';
import { LabArticleLink } from '@/components/features/labs/LabArticleLink';
import { ProductLab } from '@/components/features/labs/ProductLab';
import { isLabDoc, labFitsProduct, parseLabSpec } from '@/lib/labs/labSpec';

const prettyFieldLabel = (k: string): string =>
  k.replace(/_/g, ' ').replace(/\b\p{L}/gu, c => c.toUpperCase());

export const ProductKnowledgeTab: React.FC<{ h: ProductDetail }> = ({ h }) => {
  const {
    product, activeWorkspaceId, kbDraftCount, kbDocs: linkedDocs, publishingDocId, isOwnProduct, canEditCertificates,
    certList, findCertificateDoc, openKnowledgeDoc, publishKbDoc,
  } = h;
  const fields: Record<string, unknown> = { ...(product as unknown as { attributes?: Record<string, unknown> }).attributes, ...(product.metadata as object | null) };
  const labOf = (metadata: unknown) => (isLabDoc(metadata) ? parseLabSpec(metadata) : null);
  const kbDocs = linkedDocs.filter((d) => {
    const lab = labOf(d.metadata);
    return !lab || labFitsProduct(lab, fields.product_type);
  });
  return (
    <TabsContent value="knowledge" className="mt-6">
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-primary flex items-center gap-2">
          <BookOpen className="h-4 w-4" />
          Knowledge Base Articles
        </h3>
        {isOwnProduct && (
          <div className="flex justify-end">
            <ProductDatasheetButton productId={product.id} />
          </div>
        )}
        <ProductCertificates
          productId={product.id}
          canEdit={canEditCertificates}
          suggestedStandards={certList}
          findSourceDoc={(standard, kbDocId) => {
            const doc = (kbDocId && kbDocs.find(d => d.id === kbDocId)) || findCertificateDoc(standard);
            return doc ? { id: doc.id, title: doc.title } : null;
          }}
          onOpenDoc={openKnowledgeDoc}
        />
        <ProductDocumentSearch
          productId={product.id}
          workspaceId={activeWorkspaceId}
          searchableDocCount={kbDocs.length - kbDraftCount}
          unreviewedDocCount={kbDraftCount}
        />
        {kbDocs.length === 0 ? (
          <Card>
            <CardContent className="pt-6">
              <div className="text-center py-8 text-muted-foreground">
                <BookOpen className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p><NoneYet>No knowledge base articles yet</NoneYet></p>
                <p className="text-sm mt-2">
                  Cleaning, handling, installation and regulation guides will appear here
                  once the catalog knowledge extractor has run.
                </p>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {(() => {
              // Grouped by what the article is about; the link type is the fallback for an article without a topic.
              const groups: Record<string, typeof kbDocs> = {};
              for (const d of kbDocs) {
                const g = (typeof d.metadata?.topic === 'string' && d.metadata.topic) || d.relationship_type || 'other';
                (groups[g] = groups[g] || []).push(d);
              }
              const order = [
                'packaging',
                'packing',
                'care',
                'installation',
                'technical',
                'warranty',
                'regulation',
                'certification',
                'compliance',
                'sustainability',
                'reference',
                'legal',
                'brand',
                'other',
              ];
              const sortedKeys = Object.keys(groups).sort((a, b) => {
                const ai = order.indexOf(a);
                const bi = order.indexOf(b);
                return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
              });
              return sortedKeys.map(groupKey => (
                <div key={groupKey} className="space-y-3">
                  <h4 className="text-sm font-semibold text-primary">
                    {prettyFieldLabel(groupKey)}
                  </h4>
                  {groups[groupKey].map(doc => (
                    <Card key={doc.id} id={`kb-doc-${doc.id}`} className="scroll-mt-4">
                      <CardHeader className="pb-3">
                        <div className="flex items-start justify-between gap-2">
                          <CardTitle className="flex items-center gap-2">
                            <BookOpen className="h-4 w-4" />
                            {doc.title}
                            {doc.status !== 'published' && (
                              <Badge variant="warning" title="Held for review — the document search cannot reach it until it is published">
                                Draft
                              </Badge>
                            )}
                            {doc.link_source === 'category' && (
                              <Badge variant="neutral" title={`Linked to every product in ${doc.linked_category ?? 'this category'}`}>
                                All {doc.linked_category ?? 'Category'}
                              </Badge>
                            )}
                          </CardTitle>
                          <div className="flex items-center gap-2">
                            {doc.status !== 'published' && canEditCertificates && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={publishingDocId === doc.id}
                                onClick={() => void publishKbDoc(doc.id, doc.title)}
                              >
                                {publishingDocId === doc.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Publish'}
                              </Button>
                            )}
                            {isOwnProduct && doc.link_source === 'product' && (doc.metadata as any)?.source_document_id && (
                              <ProductDocumentDownload productId={product.id} kbDocId={doc.id} />
                            )}
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent>
                        {doc.summary && (
                          <p className="text-sm text-muted-foreground mb-3 italic">
                            {doc.summary}
                          </p>
                        )}
                        {isLabDoc(doc.metadata) ? (
                          <div className="space-y-4">
                            <ProductLab metadata={doc.metadata} product={{ name: product.name, fields }} />
                            {labOf(doc.metadata) && <LabArticleLink lab={labOf(doc.metadata)!.key}>Read the Full Article</LabArticleLink>}
                          </div>
                        ) : (
                          <div className="text-sm whitespace-pre-wrap leading-relaxed text-foreground/90">
                            {(doc.content_markdown || doc.content || '').slice(0, 1500)}
                            {(doc.content_markdown || doc.content || '').length > 1500 && '…'}
                          </div>
                        )}
                        {Array.isArray((doc.metadata as any)?.key_points) &&
                          (doc.metadata as any).key_points.length > 0 && (
                          <ul className="mt-3 space-y-1">
                            {((doc.metadata as any).key_points as string[]).slice(0, 6).map((p, i) => (
                              <li key={i} className="text-xs flex items-start gap-2 text-muted-foreground">
                                <span className="mt-1.5 w-1 h-1 rounded-full bg-muted-foreground/60 flex-shrink-0" />
                                {p}
                              </li>
                            ))}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              ));
            })()}
          </div>
        )}
      </div>
    </TabsContent>
  );
};
